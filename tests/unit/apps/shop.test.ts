import { afterEach, expect, it, vi } from "vitest";
import { ShopApp } from "../../../client/src/apps/shop/ShopApp";
import type { AppContext } from "../../../client/src/os/types";

const mocks = vi.hoisted(() => ({
  importFile: vi.fn(),
  importDownloaded: vi.fn(),
  refresh: vi.fn(),
  choose: vi.fn(),
  render: vi.fn(),
  remove: vi.fn(),
  file: undefined as ((file: File) => void) | undefined,
}));
vi.mock("../../../client/src/library", () => ({ getLibrary: () => mocks }));
vi.mock("../../../client/src/library/useLibrary", () => ({ useLibrary: { getState: () => mocks } }));
vi.mock("../../../client/src/apps/shop/controls", () => ({
  shopControls(onFile: (file: File) => void) {
    mocks.file = onFile;
    return mocks;
  },
}));

afterEach(() => {
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});

function boot(model: ConstructorParameters<typeof ShopApp>[0]) {
  const app = new ShopApp(model);
  const ctx = { sound: vi.fn(), transition: vi.fn() };
  app.start(ctx as unknown as AppContext);
  const a = () => app.button("A", true);
  return { app, ctx, a };
}

function tap(app: ShopApp, x: number, y: number) {
  app.touch({ phase: "down", x, y });
  app.touch({ phase: "up", x, y });
}

it("waits for an explicit file selection and verifies the listed release on import", async () => {
  const open = vi.fn();
  vi.stubGlobal("window", { open });
  const { app, a, ctx } = boot("lite");

  app.button("DOWN", true);
  a();
  a();
  expect(open).toHaveBeenCalledWith("https://github.com/Epicpkmn11/WordleDS/releases/tag/v3.2.3", "_blank", "noopener,noreferrer");
  expect(mocks.importFile).not.toHaveBeenCalled();
  expect(mocks.choose).not.toHaveBeenCalled();

  a();
  expect(mocks.choose).toHaveBeenCalledOnce();
  const file = new File(["data"], "release.nds");
  mocks.importFile.mockResolvedValue({ ok: false, message: "The file checksum differs from the listed release." });
  mocks.file!(file);
  await vi.waitFor(() => expect(ctx.sound).toHaveBeenLastCalledWith("error"));
  expect(mocks.importFile).toHaveBeenCalledWith(file, {
    label: "Wordle", catalogId: "wordle", expected: {
      size: 978880, sha256: "cdbf18af105abfb00c699cff1b95de48d781468a3b52aeb3bb5a431e603b7075",
    },
  });
  expect(mocks.render.mock.lastCall?.[1]).toContain("file checksum differs");

  a();
  expect(mocks.choose).toHaveBeenCalledTimes(2);
  expect(mocks.importDownloaded).not.toHaveBeenCalled();
});

it.each(["dsi", "dsixl"] as const)("installs an own file to the %s menu and ignores a cancelled touch", async (model) => {
  const { app, a, ctx } = boot(model);
  app.touch({ phase: "down", x: 220, y: 32 });
  app.cancelTouch();
  app.touch({ phase: "up", x: 220, y: 32 });
  expect(mocks.render).not.toHaveBeenCalled();

  tap(app, 220, 32);
  a();
  a();
  const file = new File(["data"], "mine.nds");
  mocks.importDownloaded.mockResolvedValue({ ok: true });
  mocks.file!(file);
  await vi.waitFor(() => expect(ctx.sound).toHaveBeenLastCalledWith("send"));
  expect(mocks.importDownloaded).toHaveBeenCalledWith(file, undefined);
  expect(mocks.importFile).not.toHaveBeenCalled();
  expect(mocks.refresh).toHaveBeenCalledOnce();
  a();
  expect(ctx.transition).toHaveBeenCalledWith("menu");
  app.stop();
  expect(mocks.remove).toHaveBeenCalledOnce();
});

it("opens the official Advance page and passes the cartridge format to the shelf importer", async () => {
  const open = vi.fn();
  vi.stubGlobal("window", { open });
  const { app, a, ctx } = boot("lite");

  for (let i = 0; i < 3; i++) app.button("RIGHT", true);
  a();
  expect(mocks.render.mock.lastCall?.[0]).toContain("GalacticInsight (jaswged)");
  a();
  expect(open).toHaveBeenCalledWith("https://galacticinsight.itch.io/healz-gba-jam", "_blank", "noopener,noreferrer");
  expect(mocks.importFile).not.toHaveBeenCalled();
  expect(mocks.render.mock.lastCall?.[1]).toContain("Healz_jam.gba");

  a();
  expect(mocks.choose).toHaveBeenCalledOnce();
  const file = new File(["data"], "Healz_jam.gba");
  mocks.importFile.mockResolvedValue({ ok: true });
  mocks.file!(file);
  await vi.waitFor(() => expect(ctx.sound).toHaveBeenLastCalledWith("send"));
  expect(mocks.importFile).toHaveBeenCalledWith(file, {
    label: "Healz", catalogId: "healz", expected: { platform: "gba" },
  });
  expect(mocks.importDownloaded).not.toHaveBeenCalled();
});

it.each(["dsi", "dsixl"] as const)("explains Advance compatibility in the %s Shop and leaves the official page available", (model) => {
  vi.stubGlobal("window", { open: vi.fn() });
  const { app, a } = boot(model);

  for (let i = 0; i < 3; i++) app.button("RIGHT", true);
  a();
  expect(mocks.render.mock.lastCall?.[1]).toBe("Advance cartridges need a DualScreen or DualScreen Lite.");
  a();
  expect(mocks.render.mock.lastCall?.[2]).toMatchObject([{ label: "Official page" }, { label: "Back" }]);
  expect(mocks.choose).not.toHaveBeenCalled();
  expect(mocks.importDownloaded).not.toHaveBeenCalled();

  app.setModel("lite");
  expect(mocks.render.mock.lastCall?.[2]).toContainEqual(expect.objectContaining({ label: "Choose .gba file" }));
});
