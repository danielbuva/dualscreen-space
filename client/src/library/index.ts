import { sha256Hex } from "../util/digest";
import { uuid } from "../util/uuid";
import { artworkBlob } from "./artwork";
import { hasErrorName } from "./backend";
import type { LibraryBackend, LibraryStore, LibraryTransaction, SaveHead, StoredRom, StoredSave } from "./backend";
import { createBrowserBackend } from "./browser";
import { readCartridgeHeader } from "./rom";
import { ADVANCE_MODEL_MESSAGE, LibraryError } from "./types";
import type { CartridgePlatform, CartridgeRecord, DownloadedTitle, GameId, GameLibrary, ImportDetails, ImportFailure, SaveRecord } from "./types";

export { LibraryError } from "./types";
export type { LibraryBackend, LibraryStore, LibraryStores, LibraryTransaction } from "./backend";
export type * from "./types";

const LABEL_COLORS = ["#e4ded1", "#d2dad8", "#d9d7e1", "#e2d6cb"];
type ImportedRom = { gameId: GameId; platform: CartridgePlatform; title: string; gameCode: string; size: number };
type Publication<T> = (tx: LibraryTransaction, game: ImportedRom) => Promise<T>;
type Published<T> = { ok: true; record: T; duplicate: boolean } | ImportFailure;

// Falls back to a JS digest where crypto.subtle is missing (plain-HTTP LAN devices).
const checksum = sha256Hex;

async function withStorage<T>(operation: () => Promise<T>): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    if (error instanceof LibraryError) throw error;
    if (hasErrorName(error, "QuotaExceededError")) {
      throw new LibraryError("quota", "There is not enough browser storage for this operation.");
    }
    throw new LibraryError("storage_unavailable", "Local library storage is unavailable.");
  }
}

async function requireCartridge(tx: LibraryTransaction, id: string): Promise<CartridgeRecord> {
  const cartridge = await tx.get("cartridges", id);
  if (!cartridge) throw new LibraryError("not_found", "The cartridge could not be found.");
  return cartridge;
}

function publicSave({ gameId, data, generation, updatedAt }: StoredSave): SaveRecord {
  return { gameId, data, generation, updatedAt };
}

function validImportSize(size: number, currentSize?: number): boolean {
  return size === currentSize || (size >= 512 && size <= 8 * 1024 * 1024 && (size & (size - 1)) === 0);
}

export function createLibrary(backend: LibraryBackend): GameLibrary {
  const transact = backend.transaction.bind(backend);

  function getRom(gameId: GameId): Promise<StoredRom | undefined> {
    return transact(["games"], "readonly", (tx) => tx.get("games", gameId));
  }

  async function readRomBytes(gameId: GameId, rom: StoredRom): Promise<Uint8Array | null> {
    if (rom.checksum !== gameId) return null;
    const stored = rom.location === "opfs"
      ? await backend.readOpfs(rom.key)
      : await transact(["roms"], "readonly", (tx) => tx.get("roms", rom.key));
    if (stored instanceof ArrayBuffer) {
      if (stored.byteLength !== rom.size) return null;
      return await checksum(stored) === rom.checksum ? new Uint8Array(stored) : null;
    }
    const blob = stored;
    if (!(blob instanceof Blob) || blob.size !== rom.size) return null;
    let bytes: ArrayBuffer;
    try {
      bytes = await blob.arrayBuffer();
    } catch (error) {
      if (hasErrorName(error, "NotReadableError") || hasErrorName(error, "NotFoundError")) return null;
      throw error;
    }
    return await checksum(bytes) === rom.checksum ? new Uint8Array(bytes) : null;
  }

  async function collectOpfsFile(id: string, key: string): Promise<void> {
    await backend.deleteOpfs(key);
    await transact(["opfsGarbage"], "readwrite", (tx) => tx.delete("opfsGarbage", id));
  }

  async function collectOpfsGarbage(): Promise<void> {
    const files = await transact(["opfsGarbage"], "readonly", (tx) => tx.all("opfsGarbage"));
    // A failed deletion stays queued for a later operation.
    await Promise.allSettled(files.map(({ id, key }) => collectOpfsFile(id, key)));
  }

  async function importRom<T>(
    file: Blob & { name?: string }, details: ImportDetails | undefined, store: LibraryStore,
    publish: Publication<T>,
  ): Promise<Published<T>> {
    try {
      return await withStorage(() => storeRom(file, details, store, publish));
    } catch (error) {
      if (error instanceof LibraryError && (error.code === "quota" || error.code === "storage_unavailable")) {
        return { ok: false, reason: error.code, message: error.message };
      }
      throw error;
    }
  }

  async function storeRom<T>(
    file: Blob & { name?: string }, details: ImportDetails | undefined, store: LibraryStore,
    publish: Publication<T>,
  ): Promise<Published<T>> {
    const expected = details?.expected;
    if (expected?.size !== undefined && file.size !== expected.size) {
      return { ok: false, reason: "corrupt", message: "The file size differs from the listed release." };
    }
    const header = await readCartridgeHeader(file, expected?.platform);
    if (!header.ok) return header;
    const blob = file.slice(0, file.size);
    const romBuffer = await blob.arrayBuffer();
    const gameId = await checksum(romBuffer);
    if (expected?.sha256 && gameId !== expected.sha256) {
      return { ok: false, reason: "corrupt", message: "The file checksum differs from the listed release." };
    }
    if (store === "downloadedTitles" && header.platform === "gba") {
      return { ok: false, reason: "unsupported_platform", message: ADVANCE_MODEL_MESSAGE };
    }

    let staged: StoredRom | undefined;
    try {
      for (;;) {
        const current = await getRom(gameId);
        const needsRom = !current || !(await readRomBytes(gameId, current));
        if (needsRom && !staged) {
          const key = uuid();
          const location = await backend.writeOpfs(key, blob) ? "opfs" : "indexeddb";
          staged = { key, location, checksum: gameId, size: blob.size };
        }
        const replacement = needsRom ? staged : undefined;
        const committed = await transact(["games", "roms", store, "opfsGarbage"], "readwrite", async (tx) => {
          if ((await tx.get("games", gameId))?.key !== current?.key) return null;
          if (replacement) {
            if (replacement.location === "indexeddb") await tx.put("roms", replacement.key, romBuffer);
            await tx.put("games", gameId, replacement);
            if (current?.location === "indexeddb") await tx.delete("roms", current.key);
            if (current?.location === "opfs") {
              await tx.put("opfsGarbage", current.key, { id: current.key, key: current.key });
            }
          }
          return { record: await publish(tx, { ...header, gameId, size: blob.size }) };
        });
        if (committed) {
          if (replacement) staged = undefined;
          await collectOpfsGarbage().catch(() => {});
          return { ok: true, record: committed.record, duplicate: current !== undefined };
        }
      }
    } finally {
      if (staged?.location === "opfs") await backend.deleteOpfs(staged.key).catch(() => {});
    }
  }

  function readSaveGenerations(gameId: GameId) {
    return transact(["saveHeads", "saves"], "readonly", async (tx) => {
      const head = await tx.get("saveHeads", gameId);
      const current = head && await tx.get("saves", head.current);
      const previous = head?.previous ? await tx.get("saves", head.previous) : undefined;
      return { head, current, previous };
    });
  }

  async function validSave(save: StoredSave | undefined, gameId: GameId): Promise<boolean> {
    return save?.gameId === gameId && save.data instanceof Uint8Array &&
      await checksum(new Uint8Array(save.data)) === save.checksum;
  }

  async function latestValid(gameId: GameId, state: Awaited<ReturnType<typeof readSaveGenerations>>) {
    if (state.head && state.current && await validSave(state.current, gameId)) {
      return { save: state.current, key: state.head.current };
    }
    if (state.head?.previous && state.previous && await validSave(state.previous, gameId)) {
      return { save: state.previous, key: state.head.previous };
    }
    return null;
  }

  async function persistSave(gameId: GameId, input: Uint8Array<ArrayBuffer> | Blob): Promise<SaveRecord> {
    const key = uuid();
    let prepared: { data: Uint8Array<ArrayBuffer>; checksum: string } | undefined;
    for (;;) {
      const state = await readSaveGenerations(gameId);
      const backup = await latestValid(gameId, state);
      if (input instanceof Blob && !validImportSize(input.size, backup?.save.data.byteLength)) {
        throw new LibraryError("invalid_save", "The save must match the current size or be a power of two from 512 B to 8 MiB.");
      }
      if (!prepared) {
        const data = input instanceof Blob ? new Uint8Array(await input.arrayBuffer()) : input;
        prepared = { data, checksum: await checksum(data) };
      }
      const save: StoredSave = {
        ...prepared, gameId, generation: (state.head?.generation ?? 0) + 1, updatedAt: Date.now(),
      };
      const committed = await transact(["saveHeads", "saves"], "readwrite", async (tx) => {
        if ((await tx.get("saveHeads", gameId))?.current !== state.head?.current) return false;
        await tx.put("saves", key, save);
        const stored = await tx.get("saves", key);
        // Read back inside the transaction. Byte equality verifies the checksum computed before staging.
        if (stored?.checksum !== save.checksum || stored.gameId !== gameId ||
            stored.generation !== save.generation || stored.updatedAt !== save.updatedAt ||
            !(stored.data instanceof Uint8Array) || stored.data.byteLength !== save.data.byteLength ||
            !stored.data.every((byte, index) => byte === save.data[index])) {
          throw new LibraryError("corrupt", "The new save could not be verified.");
        }
        const head: SaveHead = { current: key, previous: backup?.key, generation: save.generation };
        await tx.put("saveHeads", gameId, head);
        if (state.head?.current && state.head.current !== head.previous) await tx.delete("saves", state.head.current);
        if (state.head?.previous && state.head.previous !== head.previous) await tx.delete("saves", state.head.previous);
        return true;
      });
      if (committed) return publicSave(save);
    }
  }

  const library: GameLibrary = {
    list: () => withStorage(() => transact(["cartridges"], "readonly", async (tx) => {
      const cartridges = await tx.all("cartridges");
      return cartridges.sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
    })),

    async importFile(file, details) {
      const result = await importRom(file, details, "cartridges", async (tx, game) => {
        const id = uuid();
        const cartridge: CartridgeRecord = {
          id, gameId: game.gameId, kind: game.platform, label: details?.label || game.title || "Untitled",
          ...(game.platform === "gba" ? { platform: game.platform } : {}),
          labelColor: LABEL_COLORS[Number.parseInt(id.slice(0, 2), 16) % LABEL_COLORS.length],
          headerTitle: game.title, gameCode: game.gameCode, romSize: game.size, createdAt: Date.now(),
        };
        await tx.put("cartridges", id, cartridge);
        return cartridge;
      });
      return result.ok ? { ok: true, cartridge: result.record, duplicate: result.duplicate } : result;
    },

    listDownloaded: () => withStorage(() => transact(["downloadedTitles"], "readonly", async (tx) => {
      const titles = await tx.all("downloadedTitles");
      return titles.sort((a, b) => a.createdAt - b.createdAt || a.gameId.localeCompare(b.gameId));
    })),

    async importDownloaded(file, details) {
      const result = await importRom(file, details, "downloadedTitles", async (tx, game) => {
        const installed = await tx.get("downloadedTitles", game.gameId);
        if (installed && (installed.catalogId || !details?.catalogId)) return installed;
        const title: DownloadedTitle = {
          gameId: game.gameId, label: details?.label || game.title || "Untitled",
          catalogId: details?.catalogId, createdAt: installed?.createdAt ?? Date.now(),
        };
        await tx.put("downloadedTitles", game.gameId, title);
        return title;
      });
      return result.ok ? { ok: true, title: result.record } : result;
    },

    readRom: (gameId) => withStorage(async () => {
      let rom = await getRom(gameId);
      while (rom) {
        const data = await readRomBytes(gameId, rom);
        if (data) return data;
        const latest = await getRom(gameId);
        if (latest?.key === rom.key) return null;
        rom = latest;
      }
      return null;
    }),

    update: (id, patch) => withStorage(() => transact(["cartridges", "artwork"], "readwrite", async (tx) => {
      const cartridge = await requireCartridge(tx, id);
      if (patch.label !== undefined) cartridge.label = patch.label;
      if (patch.labelColor !== undefined) cartridge.labelColor = patch.labelColor;
      if ("lastPlayedAt" in patch) cartridge.lastPlayedAt = patch.lastPlayedAt;
      if ("artworkId" in patch) {
        if (patch.artworkId !== undefined && (await tx.get("artwork", patch.artworkId))?.gameId !== cartridge.gameId) {
          throw new LibraryError("not_found", "The artwork for this game could not be found.");
        }
        cartridge.artworkId = patch.artworkId;
      }
      await tx.put("cartridges", id, cartridge);
      return cartridge;
    })),

    setArtwork: (id, blob) => withStorage(async () => {
      const image = await artworkBlob(blob);
      const imageBytes = await image.arrayBuffer();
      const artworkId = uuid();
      return transact(["cartridges", "artwork"], "readwrite", async (tx) => {
        const cartridge = await requireCartridge(tx, id);
        const oldArtworkId = cartridge.artworkId;
        cartridge.artworkId = artworkId;
        await tx.put("artwork", artworkId, { id: artworkId, gameId: cartridge.gameId, bytes: imageBytes, type: image.type });
        await tx.put("cartridges", id, cartridge);
        if (oldArtworkId) {
          const cartridges = await tx.forGame("cartridges", cartridge.gameId);
          if (!cartridges.some((record) => record.artworkId === oldArtworkId)) await tx.delete("artwork", oldArtworkId);
        }
        return cartridge;
      });
    }),

    readArtwork: (id) => withStorage(() => transact(["artwork"], "readonly", async (tx) => {
      const art = await tx.get("artwork", id);
      if (!art) return null;
      if (art.blob) return art.blob;
      return art.bytes ? new Blob([art.bytes], { type: art.type ?? "application/octet-stream" }) : null;
    })),

    remove: (id, opts) => withStorage(async () => {
      if (!opts?.purge) {
        await transact(["cartridges"], "readwrite", (tx) => tx.delete("cartridges", id));
        return;
      }
      const garbage = await transact(
        ["cartridges", "downloadedTitles", "games", "roms", "artwork", "saves", "saveHeads", "opfsGarbage"], "readwrite", async (tx) => {
          const cartridge = await tx.get("cartridges", id);
          if (!cartridge) return tx.get("opfsGarbage", id);
          await tx.delete("cartridges", id);
          const { gameId } = cartridge;
          if ((await tx.forGame("cartridges", gameId)).length > 0) return;
          if (await tx.get("downloadedTitles", gameId)) return;
          const rom = await tx.get("games", gameId);
          const head = await tx.get("saveHeads", gameId);
          if (head?.current) await tx.delete("saves", head.current);
          if (head?.previous) await tx.delete("saves", head.previous);
          await tx.delete("saveHeads", gameId);
          for (const artwork of await tx.forGame("artwork", gameId)) await tx.delete("artwork", artwork.id);
          await tx.delete("games", gameId);
          if (rom?.location === "indexeddb") await tx.delete("roms", rom.key);
          if (rom?.location === "opfs") {
            const entry = { id, key: rom.key };
            await tx.put("opfsGarbage", id, entry);
            return entry;
          }
        },
      );
      if (garbage) await collectOpfsFile(garbage.id, garbage.key);
    }),

    readSave: (gameId) => withStorage(async () => {
      const state = await readSaveGenerations(gameId);
      const latest = await latestValid(gameId, state);
      if (!latest && state.head) throw new LibraryError("corrupt", "The game's save data is damaged.");
      return latest ? publicSave(latest.save) : null;
    }),
    writeSave: (gameId, data) => withStorage(() => persistSave(gameId, new Uint8Array(data))),
    async exportSave(gameId) {
      const save = await library.readSave(gameId);
      return save ? new Blob([new Uint8Array(save.data)], { type: "application/octet-stream" }) : null;
    },
    importSave: (gameId, file) => withStorage(() => persistSave(gameId, file)),
    usage: () => withStorage(() => backend.usage()),
    requestPersistence: () => withStorage(() => backend.requestPersistence()),
  };

  return library;
}

let library: GameLibrary | undefined;

export function getLibrary(): GameLibrary {
  return library ??= createLibrary(createBrowserBackend());
}
