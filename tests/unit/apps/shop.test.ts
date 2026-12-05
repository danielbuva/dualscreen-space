import { afterEach, expect, it, vi } from "vitest";
import { ShopApp } from "../../../client/src/apps/shop/ShopApp";
import { createLibrary } from "../../../client/src/library";
import { advanceHomebrewGames } from "../../../client/src/library/homebrew";
import type { AppContext } from "../../../client/src/os/types";
import { advanceTestRom } from "../../fixtures/advance";
import { MemoryBackend } from "../library/memoryBackend";

const mocks = vi.hoisted(() => ({
  importFile: vi.fn(),
  importDownloaded: vi.fn(),
  refresh: vi.fn(),
  choose: vi.fn(),
  render: vi.fn(),
  setStatus: vi.fn(),
  remove: vi.fn(),
  file: undefined as ((file: File) => void) | undefined,
}));
vi.mock("../../../client/src/library", async (original) => ({
  ...await original<typeof import("../../../client/src/library")>(),
  getLibrary: () => mocks,
}));
vi.mock("../../../client/src/library/homebrew", async (original) => {
  const catalog = await original<typeof import("../../../client/src/library/homebrew")>();
  const { createHash } = await import("node:crypto");
  const { advanceTestRom } = await import("../../fixtures/advance");
  const [healz, ...otherGames] = catalog.advanceHomebrewGames;
  const bytes = advanceTestRom();
  const direct = { ...healz.direct!, size: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex") };
  return { ...catalog, advanceHomebrewGames: [{ ...healz, direct }, ...otherGames] };
});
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

const healz = advanceHomebrewGames[0];
const source = healz.direct!;
const status = () => mocks.render.mock.lastCall?.[1];
const controls = () => mocks.render.mock.lastCall?.[2];

function openHealz(model: ConstructorParameters<typeof ShopApp>[0] = "lite") {
  const shop = boot(model);
  for (let i = 0; i < 3; i++) shop.app.button("RIGHT", true);
  shop.a();
  return shop;
}

function useLocalLibrary() {
  const backend = new MemoryBackend();
  backend.useOpfs = true;
  const library = createLibrary(backend);
  mocks.importFile.mockImplementation(library.importFile);
  return { backend, library };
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

it("downloads from the developer only after Get, reports progress and adds the verified file to the shelf", async () => {
  const open = vi.fn();
  vi.stubGlobal("window", { open });
  const rom = advanceTestRom();
  const fetch = vi.fn().mockResolvedValue(new Response(new ReadableStream({
    start(controller) {
      controller.enqueue(rom.slice(0, 128));
      controller.enqueue(rom.slice(128));
      controller.close();
    },
  })));
  vi.stubGlobal("fetch", fetch);
  const { library } = useLocalLibrary();
  const { a, ctx } = openHealz();

  expect(mocks.render.mock.lastCall?.[0]).toContain("GalacticInsight (jaswged)");
  expect(status()).toContain("Downloads from the developer’s GitHub repository");
  expect(fetch).not.toHaveBeenCalled();
  a();
  await vi.waitFor(() => expect(ctx.sound).toHaveBeenLastCalledWith("send"));
  expect(fetch).toHaveBeenCalledExactlyOnceWith(source.url, {
    mode: "cors", signal: expect.any(AbortSignal), credentials: "omit", referrerPolicy: "no-referrer",
    redirect: "error", cache: "no-store",
  });
  expect(mocks.setStatus).toHaveBeenCalledWith("Downloading… 25%\n128 of 512 bytes");
  expect(mocks.setStatus).toHaveBeenLastCalledWith("Downloading… 100%\n512 of 512 bytes");
  expect(mocks.importFile).toHaveBeenCalledExactlyOnceWith(expect.any(Blob), {
    label: "Healz", catalogId: "healz", expected: { platform: "gba", size: source.size, sha256: source.sha256 },
  });
  expect(await library.list()).toEqual([expect.objectContaining({ label: "Healz", platform: "gba", gameId: source.sha256 })]);
  expect(await library.readRom(source.sha256)).toEqual(rom);
  expect(open).not.toHaveBeenCalled();
  expect(mocks.importDownloaded).not.toHaveBeenCalled();
});

it("verifies the checksum before the library stores a direct file", async () => {
  const rom = advanceTestRom();
  rom[rom.length - 1] ^= 1;
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(rom)));
  const { backend, library } = useLocalLibrary();
  openHealz().a();

  await vi.waitFor(() => expect(status()).toContain("file checksum differs"));
  expect(controls()).toContainEqual(expect.objectContaining({ label: "Official page" }));
  expect(await library.list()).toEqual([]);
  expect(backend.opfs.size).toBe(0);
});

it.each([511, 513])("rejects a download of %s bytes before import", async (size) => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(new Uint8Array(size))));
  openHealz().a();

  await vi.waitFor(() => expect(status()).toContain("file size differs"));
  expect(mocks.importFile).not.toHaveBeenCalled();
  expect(controls()).toContainEqual(expect.objectContaining({ label: "Choose .gba file" }));
});

it.each([true, false])("offers the official page and manual import after a failed fetch (online: %s)", async (onLine) => {
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));
  vi.stubGlobal("navigator", { onLine });
  const open = vi.fn();
  vi.stubGlobal("window", { open });
  const { a, ctx } = openHealz();
  a();

  await vi.waitFor(() => expect(status()).toContain(onLine ? "Couldn’t download" : "You’re offline"));
  expect(open).not.toHaveBeenCalled();
  controls().find(({ id }: { id: string }) => id === "source").run();
  expect(open).toHaveBeenCalledWith(healz.url, "_blank", "noopener,noreferrer");
  a();
  expect(mocks.choose).toHaveBeenCalledOnce();
  const file = new File([advanceTestRom()], "Healz_jam.gba");
  mocks.importFile.mockResolvedValue({ ok: true });
  mocks.file!(file);
  await vi.waitFor(() => expect(ctx.sound).toHaveBeenLastCalledWith("send"));
  expect(mocks.importFile).toHaveBeenCalledWith(file, {
    label: "Healz", catalogId: "healz", expected: { platform: "gba" },
  });
});

it.each(["cancel", "stop"] as const)("aborts the in-progress fetch on %s", async (action) => {
  let requestSignal: AbortSignal | undefined;
  const fetch = vi.fn(async (_url: string, { signal }: RequestInit) => {
    requestSignal = signal!;
    return new Response(new ReadableStream({
      start(controller) {
        controller.enqueue(new Uint8Array(128));
        signal!.addEventListener("abort", () => controller.error(signal!.reason), { once: true });
      },
    }));
  });
  vi.stubGlobal("fetch", fetch);
  const { app, a, ctx } = openHealz();
  a();
  await vi.waitFor(() => expect(mocks.setStatus).toHaveBeenCalledWith("Downloading… 25%\n128 of 512 bytes"));
  expect(controls()).toMatchObject([{ label: "Cancel download" }]);

  if (action === "cancel") app.button("B", true);
  else app.stop();
  expect(requestSignal?.aborted).toBe(true);
  if (action === "cancel") {
    expect(status()).toContain("Download canceled");
    expect(controls()).toContainEqual(expect.objectContaining({ label: "Get (free)" }));
  }
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(mocks.importFile).not.toHaveBeenCalled();
  expect(ctx.sound).not.toHaveBeenCalledWith("error");
});

it.each(["dsi", "dsixl"] as const)("explains Advance compatibility in the %s Shop and leaves the official page available", (model) => {
  const open = vi.fn();
  const fetch = vi.fn();
  vi.stubGlobal("window", { open });
  vi.stubGlobal("fetch", fetch);
  const { app, a } = openHealz(model);

  expect(status()).toContain("Advance cartridges need a DualScreen or DualScreen Lite.");
  expect(controls()).toMatchObject([{ label: "Official page" }, { label: "Back" }]);
  a();
  expect(open).toHaveBeenCalledWith(healz.url, "_blank", "noopener,noreferrer");
  expect(fetch).not.toHaveBeenCalled();
  expect(mocks.choose).not.toHaveBeenCalled();
  expect(mocks.importDownloaded).not.toHaveBeenCalled();

  app.setModel("lite");
  expect(controls()).toContainEqual(expect.objectContaining({ label: "Get (free)" }));
});
