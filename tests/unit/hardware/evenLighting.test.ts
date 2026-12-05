import { afterEach, expect, it, vi } from "vitest";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

it("defaults older environments to scene lighting and restores the explicit override", async () => {
  let stored = JSON.stringify({ room: "desk", daylight: "night" });
  vi.stubGlobal("localStorage", {
    getItem: () => stored,
    setItem: (_key: string, value: string) => { stored = value; },
  });
  const { setRoom, useRoom } = await import("../../../client/src/environments/preference");
  expect(useRoom.getState()).toMatchObject({ room: "desk", daylight: "night", evenLighting: false });
  setRoom({ evenLighting: true });
  setRoom({ room: "bedroom", daylight: "sunset" });
  vi.resetModules();
  const reloaded = await import("../../../client/src/environments/preference");
  expect(reloaded.useRoom.getState()).toMatchObject({ room: "bedroom", daylight: "sunset", evenLighting: true });
  reloaded.setRoom({ evenLighting: false });
  expect(JSON.parse(stored)).toEqual({ room: "bedroom", daylight: "sunset", evenLighting: false });
});
