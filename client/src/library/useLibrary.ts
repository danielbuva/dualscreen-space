import { create } from "zustand";
import { ADVANCE_SLOT_MESSAGE, cartridgeFits } from "../hardware/cartridge/platform";
import { system } from "../os/System";
import { useStore } from "../store/profile";
import { getLibrary } from "./index";
import type { CartridgeRecord, DownloadedTitle, StorageUsage } from "./types";

/**
 * UI-facing state for the local cartridge collection and the card in the slot.
 * The card in the slot is remembered across reloads (it is physically still
 * inserted), but a game never auto-starts: the user launches it from the menu.
 */
const SLOT_KEY = "pc:slot";
let refreshVersion = 0;

function savedSlot(): string | null {
  try {
    return localStorage.getItem(SLOT_KEY);
  } catch {
    return null;
  }
}
function rememberSlot(id: string | null) {
  try {
    if (id) localStorage.setItem(SLOT_KEY, id);
    else localStorage.removeItem(SLOT_KEY);
  } catch {}
}

interface LibraryState {
  loaded: boolean;
  cartridges: CartridgeRecord[];
  downloadedTitles: DownloadedTitle[];
  insertedId: string | null;
  usage: StorageUsage | null;
  error: string | null;
  /** The running game could not write its save (cleared when a save succeeds). */
  saveError: string | null;
  refresh(): Promise<void>;
  importFiles(files: Iterable<File>): Promise<{ imported: number; failed: string[] }>;
  /** Seat a card in the console's slot (after the 3D animation, or directly). */
  seat(cartridgeId: string): void;
  /** Pull the card out (flushes a running game's save first). */
  unseat(): Promise<void>;
  rename(cartridgeId: string, label: string): Promise<void>;
  remove(cartridgeId: string): Promise<void>;
}

export const useLibrary = create<LibraryState>()((set, get) => ({
  loaded: false,
  cartridges: [],
  downloadedTitles: [],
  insertedId: null,
  usage: null,
  error: null,
  saveError: null,

  async refresh() {
    const version = ++refreshVersion;
    const lib = getLibrary();
    try {
      const [cartridges, downloadedTitles, usage] = await Promise.all([
        lib.list(), lib.listDownloaded(), lib.usage().catch(() => null),
      ]);
      if (version !== refreshVersion) return;
      cartridges.sort((a, b) => a.createdAt - b.createdAt);
      set({ cartridges, downloadedTitles, usage, loaded: true, error: null });
      // Restore the card that was in the slot before a reload.
      const slot = savedSlot();
      if (!get().insertedId && slot && cartridges.some((c) => c.id === slot)) get().seat(slot);
      else if (slot && !cartridges.some((c) => c.id === slot)) rememberSlot(null);
    } catch (e) {
      if (version !== refreshVersion) return;
      set({ loaded: true, error: e instanceof Error ? e.message : "Library unavailable" });
    }
  },

  async importFiles(files) {
    const lib = getLibrary();
    let imported = 0;
    const failed: string[] = [];
    for (const f of files) {
      const r = await lib.importFile(f).catch((e) => ({ ok: false as const, message: String(e?.message ?? e) }));
      if (r.ok) imported++;
      // The failure message is shown locally only; filenames never leave the page.
      else failed.push(`${f.name}: ${r.message}`);
    }
    await get().refresh();
    return { imported, failed };
  },

  seat(cartridgeId) {
    const c = get().cartridges.find((x) => x.id === cartridgeId);
    if (!c) return;
    if (!cartridgeFits(c.platform, useStore.getState().hardware.model)) {
      if (savedSlot() === c.id) rememberSlot(null);
      set({ error: ADVANCE_SLOT_MESSAGE });
      return;
    }
    if (system.cartridge && system.cartridge.cartridgeId !== cartridgeId) return; // slot occupied
    system.insertCartridge({ cartridgeId: c.id, gameId: c.gameId, label: c.label });
    rememberSlot(c.id);
    set(({ error }) => ({ insertedId: c.id, error: error === ADVANCE_SLOT_MESSAGE ? null : error }));
  },

  async unseat() {
    rememberSlot(null);
    set({ insertedId: null });
    await system.ejectCartridge();
  },

  async rename(cartridgeId, label) {
    const clean = label.replace(/\s+/g, " ").trim().slice(0, 40) || "Untitled";
    await getLibrary().update(cartridgeId, { label: clean });
    system.relabelCartridge(cartridgeId, clean);
    await get().refresh();
  },

  async remove(cartridgeId) {
    if (get().insertedId === cartridgeId) await get().unseat();
    await getLibrary().remove(cartridgeId);
    await get().refresh();
  },
}));

useStore.subscribe(({ hardware }, previous) => {
  if (hardware.model === previous.hardware.model) return;
  const { cartridges, insertedId, unseat, error } = useLibrary.getState();
  const platform = cartridges.find(({ id }) => id === insertedId)?.platform;
  if (!cartridgeFits(platform, hardware.model)) {
    useLibrary.setState({ error: ADVANCE_SLOT_MESSAGE });
    void unseat();
  } else if (error === ADVANCE_SLOT_MESSAGE) {
    useLibrary.setState({ error: null });
  }
});
