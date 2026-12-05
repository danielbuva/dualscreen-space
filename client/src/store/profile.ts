import { create } from "zustand";
import { persist } from "zustand/middleware";
import { canPersistDeviceProfile, deviceResetPending } from "../device/session";
import { CHARMS, MAX_CHARMS, STICKERS, STRAPS, accessoryIds, isAccessoryId, type CharmId, type StickerId, type StrapId } from "../hardware/accessories/catalog";
import { savedPlacement, type StickerPlacement } from "../hardware/accessories/placement";
import { DEFAULT_SHELL, isShellForModel } from "../hardware/palettes";
import type { Orientation } from "../orientation";
import type { Appearance } from "../ui/theme";

/** DS user settings, stored locally. Chat shares the nickname, colour and personal message. */
export interface Profile {
  nickname: string;
  color: number;
  message: string;
  birthMonth: number;
  birthDay: number;
  /** Whether the first-boot nickname setup has been completed. */
  configured: boolean;
}

/** Console-wide system settings (not part of the user's public profile). */
export interface SystemSettings {
  /** Shared backlight step 0..3; −1 selects the additional dim DSi/XL level. */
  brightness: number;
  /** Original DS display light. Profiles without a saved choice start with it on. */
  originalDisplayLight?: boolean;
  /** Virtual clock = real time + this offset (ms). Set via Settings → Clock. */
  clockOffsetMs: number;
  alarm: { enabled: boolean; hour: number; minute: number };
}

export const DEFAULT_SETTINGS: SystemSettings = {
  brightness: 3,
  clockOffsetMs: 0,
  alarm: { enabled: false, hour: 7, minute: 0 },
};

export type ConsoleModel = "lite" | "phat" | "dsi" | "dsixl";
const LEGACY_MODEL: ConsoleModel = "lite";

export interface Hardware {
  model: ConsoleModel;
  shell: string;
  shellByModel: Partial<Record<ConsoleModel, string>>;
  buttons: string;
  stylus: string;
  /** First charm, for compatibility with the single-charm hardware setting. */
  charm: CharmId | null;
  charms: CharmId[];
  strap: StrapId | null;
  stickers: StickerId[];
  stickerPlacement?: StickerPlacement;
}

const DEFAULT_HARDWARE: Hardware = {
  model: "phat",
  shell: DEFAULT_SHELL.phat,
  shellByModel: {},
  buttons: "default",
  stylus: "default",
  charm: null,
  charms: [],
  strap: null,
  stickers: [],
};

function accessories(hardware: Partial<Hardware>) {
  const charms = accessoryIds(CHARMS, hardware.charms ?? [hardware.charm], MAX_CHARMS);
  const stickers = accessoryIds(STICKERS, hardware.stickers, Object.keys(STICKERS).length);
  return {
    charm: charms[0] ?? null,
    charms,
    strap: isAccessoryId(STRAPS, hardware.strap) ? hardware.strap : null,
    stickers, stickerPlacement: savedPlacement(hardware.stickerPlacement, stickers),
  };
}

function updateHardware(current: Hardware, patch: Partial<Hardware>): Hardware {
  const model = patch.model ?? current.model;
  const shellByModel = { ...current.shellByModel, [current.model]: current.shell, ...patch.shellByModel };
  const preferred = patch.shell ?? shellByModel[model];
  const shell = isShellForModel(model, preferred) ? preferred : DEFAULT_SHELL[model];
  const charms = patch.charms !== undefined || patch.charm !== undefined
    ? accessoryIds(CHARMS, patch.charms ?? [patch.charm], MAX_CHARMS)
    : current.charms;
  const stickers = patch.stickers === undefined ? current.stickers : accessoryIds(STICKERS, patch.stickers, Object.keys(STICKERS).length);
  const stickerPlacement = patch.stickerPlacement === undefined && patch.stickers === undefined
    ? current.stickerPlacement : savedPlacement(patch.stickerPlacement ?? current.stickerPlacement, stickers);
  return {
    ...current, ...patch, model, shell,
    shellByModel: { ...shellByModel, [model]: shell },
    charms,
    charm: charms[0] ?? null,
    strap: patch.strap === undefined ? current.strap : isAccessoryId(STRAPS, patch.strap) ? patch.strap : null,
    stickers, stickerPlacement,
  };
}

export type FlatLayout = "auto" | "stacked" | "horizontal" | "single";

interface Store {
  profile: Profile;
  hardware: Hardware;
  settings: SystemSettings;
  view: "3d" | "flat";
  orientation: Orientation;
  flatLayout: FlatLayout;
  flatSwap: boolean;
  /** Look of the space around the console. OLED makes dark mode true black. */
  appearance: Appearance;
  oled: boolean;
  setSettings(p: Partial<SystemSettings>): void;
  setProfile(p: Partial<Profile>): void;
  setHardware(h: Partial<Hardware>): void;
  setView(v: "3d" | "flat"): void;
  setOrientation(orientation: Orientation): void;
  setFlatLayout(layout: FlatLayout): void;
  setFlatSwap(swapped: boolean): void;
  setAppearance(a: Appearance): void;
  setOled(on: boolean): void;
}

const randomName = () => "Player" + Math.floor(Math.random() * 90 + 10);
const PROFILE_KEY = "dualscreen:v1";

function readDeviceProfile(key: string) {
  if (deviceResetPending()) return null;
  try {
    const saved = localStorage.getItem(key);
    return saved ? JSON.parse(saved) : null;
  } catch {
    return null;
  }
}

export const hasSavedProfileAtStartup = !!readDeviceProfile(PROFILE_KEY)?.state;

export const useStore = create<Store>()(
  persist(
    (set) => ({
      profile: {
        nickname: randomName(),
        color: Math.floor(Math.random() * 16),
        message: "",
        birthMonth: 1,
        birthDay: 1,
        configured: false,
      },
      hardware: DEFAULT_HARDWARE,
      settings: DEFAULT_SETTINGS,
      view: "3d",
      orientation: "normal",
      flatLayout: "auto",
      flatSwap: false,
      appearance: "system",
      oled: false,
      setSettings: (p) => set((s) => ({ settings: { ...s.settings, ...p } })),
      setProfile: (p) => set((s) => ({ profile: { ...s.profile, ...p } })),
      setHardware: (h) => set((s) => ({ hardware: updateHardware(s.hardware, h) })),
      setView: (view) => set({ view }),
      setOrientation: (orientation) => set({ orientation }),
      setFlatLayout: (flatLayout) => set({ flatLayout }),
      setFlatSwap: (flatSwap) => set({ flatSwap }),
      setAppearance: (appearance) => set({ appearance }),
      setOled: (oled) => set({ oled }),
    }),
    {
      name: PROFILE_KEY,
      version: 5,
      migrate: (persisted, version) => migrateStore(persisted, version) as unknown as Store,
      merge: (persisted, current) => {
        const saved = persisted as Partial<Store> | undefined;
        const hardware = saved?.hardware;
        const model = hardware?.model && Object.hasOwn(DEFAULT_SHELL, hardware.model) ? hardware.model : saved ? LEGACY_MODEL : current.hardware.model;
        const shell = isShellForModel(model, hardware?.shell) ? hardware.shell : DEFAULT_SHELL[model];
        return { ...current, ...saved, hardware: { ...current.hardware, ...hardware, model, shell, ...accessories(hardware ?? {}) } };
      },
      storage: {
        getItem: readDeviceProfile,
        setItem: (k, v) => {
          if (!canPersistDeviceProfile()) return;
          try {
            localStorage.setItem(k, JSON.stringify(v));
          } catch {}
        },
        removeItem: (k) => {
          try {
            localStorage.removeItem(k);
          } catch {}
        },
      },
    },
  ),
);

/** Pure persisted-state migration (exported for tests). */
export function migrateStore(persisted: unknown, version: number): Record<string, unknown> {
  const st = { ...((persisted as Record<string, unknown>) ?? {}) };
  const hardware = (st.hardware ?? {}) as Partial<Hardware>;
  if (version < 2) {
    const prev = (st.settings ?? {}) as Partial<SystemSettings>;
    st.settings = { ...DEFAULT_SETTINGS, ...prev, alarm: { ...DEFAULT_SETTINGS.alarm, ...(prev.alarm ?? {}) } };
  }
  if (version < 3) {
    const prev = hardware;
    const model = prev.model && Object.hasOwn(DEFAULT_SHELL, prev.model) ? prev.model : LEGACY_MODEL;
    const shell = isShellForModel(model, prev.shell) ? prev.shell : DEFAULT_SHELL[model];
    // Earlier builds rendered Lite colours even when a different model was stored.
    const lite = isShellForModel("lite", prev.shell) ? { lite: prev.shell } : {};
    st.hardware = { ...DEFAULT_HARDWARE, ...prev, model, shell, shellByModel: { ...lite, [model]: shell } };
  }
  if (version < 4) {
    const previous = (st.hardware ?? {}) as Partial<Hardware>;
    st.hardware = { ...DEFAULT_HARDWARE, ...previous, ...accessories(hardware) };
  }
  return st;
}
