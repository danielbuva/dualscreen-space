import { afterEach, expect, it, vi } from "vitest";
import { posterLayout } from "../../../client/src/hardware/posterLayout";
import { startupPosterSpec } from "../../../client/src/hardware/startupPoster";
import type { Hardware } from "../../../client/src/store/profile";

vi.mock("../../../client/src/store/profile", () => ({ hasSavedProfileAtStartup: true }));

const hardware: Hardware = {
  model: "lite", shell: "polar-white", shellByModel: {}, buttons: "default", stylus: "default",
  charm: null, charms: [], strap: null, stickers: [],
};

afterEach(() => vi.unstubAllGlobals());

it("invalidates the saved frame when only the geometry revision changes", () => {
  vi.stubGlobal("window", { innerHeight: 760 });
  vi.stubGlobal("innerHeight", 760);
  vi.stubGlobal("innerWidth", 1100);
  vi.stubGlobal("devicePixelRatio", 1);
  vi.stubGlobal("document", { querySelector: () => null, querySelectorAll: () => [] });
  const key = () => startupPosterSpec(hardware, "normal", "light", true).key;
  vi.stubGlobal("__GEOMETRY_SOURCE__", "previous");
  const previous = key();
  vi.stubGlobal("__GEOMETRY_SOURCE__", "current");
  expect(key()).not.toBe(previous);
  vi.stubGlobal("__GEOMETRY_SOURCE__", "previous");
  expect(key()).toBe(previous);
});

it("uses a centre crop with enough HUD clearance and whole-pixel alignment", () => {
  vi.stubGlobal("window", { innerHeight: 600 });
  vi.stubGlobal("innerHeight", 600);
  vi.stubGlobal("devicePixelRatio", 1);
  vi.stubGlobal("__GEOMETRY_SOURCE__", "current");
  const hud = { top: 12, height: 34, bottom: 46 };
  vi.stubGlobal("document", {
    querySelector: () => null,
    querySelectorAll: () => [{ getBoundingClientRect: () => hud }],
  });
  const url = () => startupPosterSpec(hardware, "normal", "light", true).stock;
  vi.stubGlobal("innerWidth", 800);
  expect(url()).toMatch(/lite-860x600\.webp$/);
  vi.stubGlobal("innerWidth", 801);
  expect(url()).toBeUndefined();
  vi.stubGlobal("innerWidth", 400);
  expect(url()).toBeUndefined();
  vi.stubGlobal("innerWidth", 862);
  expect(url()).toBeUndefined();
  vi.stubGlobal("innerWidth", 800);
  hud.bottom -= 30;
  expect(url()).toMatch(/lite-860x600\.webp$/);
});

it("uses the same authored desktop insets for a nearby HUD and the live camera", () => {
  vi.stubGlobal("window", { innerHeight: 600 });
  vi.stubGlobal("innerHeight", 600);
  vi.stubGlobal("innerWidth", 800);
  vi.stubGlobal("devicePixelRatio", 1);
  vi.stubGlobal("__GEOMETRY_SOURCE__", "current");
  const hud = { top: 12, height: 31, bottom: 43 };
  vi.stubGlobal("document", {
    querySelector: () => null,
    querySelectorAll: () => [{ getBoundingClientRect: () => hud }],
  });
  const getSpec = () => startupPosterSpec(hardware, "normal", "light", true);
  expect(posterLayout("lite").insets).toEqual({ top: 126, bottom: 28, side: 14 });
  const padded = getSpec();
  expect(padded.stock).toMatch(/lite-860x600\.webp$/);

  hud.bottom = 45;
  expect(getSpec()).toEqual(padded);

  hud.bottom = 117;
  expect(posterLayout("lite").insets.top).toBe(127);
  expect(getSpec().stock).toBeUndefined();
});

it("keeps the camera insets relative to the 3D shell as the short viewport scrolls", () => {
  vi.stubGlobal("window", { innerHeight: 256 });
  vi.stubGlobal("innerHeight", 256);
  vi.stubGlobal("innerWidth", 320);
  let scroll = 0;
  vi.stubGlobal("document", {
    querySelector: () => ({ getBoundingClientRect: () => ({ height: 440, top: -scroll }) }),
    querySelectorAll: () => [{ top: 12, height: 72 }].map(({ top, height }) => ({
      getBoundingClientRect: () => ({ top: top - scroll, height, bottom: top + height - scroll }),
    })),
  });
  expect(posterLayout("lite").insets).toEqual({ top: 94, bottom: 28, side: 14 });
  scroll = 165;
  expect(posterLayout("lite").insets).toEqual({ top: 94, bottom: 28, side: 14 });
});
