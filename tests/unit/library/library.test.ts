import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { createLibrary, getLibrary, LibraryError } from "../../../client/src/library";
import type { ImportResult } from "../../../client/src/library";
import { MemoryBackend } from "./memoryBackend";
import { advanceTestRom } from "../../fixtures/advance";

function setHeaderCrc(bytes: Uint8Array<ArrayBuffer>) {
  const table = Array.from({ length: 256 }, (_, i) => {
    for (let bit = 0; bit < 8; bit++) i = i & 1 ? (i >>> 1) ^ 0xa001 : i >>> 1;
    return i;
  });
  let crc = 0xffff;
  for (const byte of bytes.subarray(0, 0x15e)) crc = (crc >>> 8) ^ table[(crc ^ byte) & 0xff];
  new DataView(bytes.buffer).setUint16(0x15e, crc, true);
}

function romBytes(title = "  DRAW  ", unitCode = 0) {
  const bytes = new Uint8Array(128 * 1024);
  const header = new DataView(bytes.buffer);
  const encoder = new TextEncoder();
  bytes.set(encoder.encode(title), 0);
  bytes.set(encoder.encode("TEST"), 0x0c);
  header.setUint8(0x12, unitCode);
  header.setUint32(0x20, 0x4000, true);
  header.setUint32(0x2c, 0x100, true);
  header.setUint32(0x30, 0x5000, true);
  header.setUint32(0x3c, 0x100, true);
  setHeaderCrc(bytes);
  return bytes;
}

function imported(result: ImportResult) {
  if (!result.ok) throw new Error(`Import failed with ${result.reason}`);
  return result;
}

const saveBytes = (byte: number, size = 512) => new Uint8Array(size).fill(byte);
const png = () => new Blob([Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)]);

describe("local game library", () => {
  it("imports small Advance cartridges by their header and preserves platform across rereads", async () => {
    const library = createLibrary(new MemoryBackend());
    const rom = advanceTestRom();
    const { cartridge } = imported(await library.importFile(new File([rom], "homebrew.GBA")));
    expect(cartridge).toMatchObject({ platform: "gba", label: "Advance Test", gameCode: "ADVT" });
    expect(await library.readRom(cartridge.gameId)).toEqual(rom);
    expect(await library.list()).toEqual([cartridge]);
    expect(await library.importFile(new Blob([rom]))).toMatchObject({ duplicate: true, cartridge: { platform: "gba" } });

    rom[0xbd] ^= 1;
    expect(await library.importFile(new File([rom], "invalid.gba"))).toMatchObject({ reason: "corrupt" });
    const oversized = new File([], "oversized.gba");
    Object.defineProperty(oversized, "size", { value: 32 * 1024 * 1024 + 1 });
    expect(await library.importFile(oversized)).toMatchObject({ reason: "too_large" });
  });

  it("verifies an Advance release before shelving it and never publishes a Camera icon", async () => {
    const backend = new MemoryBackend();
    backend.useOpfs = true;
    const library = createLibrary(backend);
    const rom = advanceTestRom();
    const file = new File([rom], "advance.gba");
    const gameId = createHash("sha256").update(rom).digest("hex");
    const details = { label: "Shop Advance", expected: { size: file.size, sha256: gameId } };

    expect(await library.importFile(file, { expected: { size: file.size + 1 } }))
      .toMatchObject({ reason: "corrupt", message: expect.stringContaining("size") });
    expect(await library.importFile(file, { expected: { sha256: "0".repeat(64) } }))
      .toMatchObject({ reason: "corrupt", message: expect.stringContaining("checksum") });
    expect(await library.importFile(new File([romBytes()], "other.nds"), { expected: { platform: "gba" } }))
      .toMatchObject({ reason: "not_gba" });
    // A recognized header is authoritative even for a generic file picker.
    expect(await library.importDownloaded(new Blob([rom]), details)).toMatchObject({
      reason: "unsupported_platform", message: "Advance cartridges need a DualScreen or DualScreen Lite.",
    });
    expect(await library.listDownloaded()).toEqual([]);
    expect(await library.list()).toEqual([]);
    expect(backend.store("games").size).toBe(0);
    expect(backend.opfs.size).toBe(0);

    expect(await library.importFile(file, details)).toMatchObject({
      ok: true, cartridge: { gameId, kind: "gba", platform: "gba", label: details.label },
    });
  });

  it("uses SHA-256 identity across filenames while keeping separate cartridge records", async () => {
    const backend = new MemoryBackend();
    const library = createLibrary(backend);
    const bytes = romBytes();
    const first = imported(await library.importFile(new File([bytes], "one.nds")));
    const second = imported(await library.importFile(new File([bytes], "two.nds")));
    const gameId = createHash("sha256").update(bytes).digest("hex");
    expect(first.duplicate).toBe(false);
    expect(second.duplicate).toBe(true);
    expect(first.cartridge).toMatchObject({ gameId, headerTitle: "DRAW", label: "DRAW", gameCode: "TEST" });
    expect(first.cartridge.labelColor).toMatch(/^#[0-9a-f]{6}$/);
    expect(second.cartridge.gameId).toBe(gameId);
    expect(second.cartridge.id).not.toBe(first.cartridge.id);
    expect(backend.store("roms").size).toBe(1);
    expect(await library.readRom(gameId)).toEqual(bytes);

    const updated = await library.update(first.cartridge.id, {
      label: "My cartridge", labelColor: "#123456", lastPlayedAt: 123,
    });
    expect(updated).toMatchObject({ id: first.cartridge.id, gameId, label: "My cartridge", labelColor: "#123456", lastPlayedAt: 123 });
    expect(await library.list()).toEqual(expect.arrayContaining([updated, second.cartridge]));
  });

  it("accepts plausible headers and rejects bad sizes, identification, CRC and section bounds", async () => {
    const library = createLibrary(new MemoryBackend());
    const untitled = imported(await library.importFile(new Blob([romBytes("", 2)])));
    expect(untitled.cartridge.label).toBe("Untitled");
    expect(await library.importFile(new Blob([new Uint8Array(1024)]))).toMatchObject({ reason: "not_nds" });
    const oversized = new Blob();
    Object.defineProperty(oversized, "size", { value: 512 * 1024 * 1024 + 1 });
    expect(await library.importFile(oversized)).toMatchObject({ reason: "too_large" });
    expect(await library.importFile(new Blob([romBytes("DRAW", 4)]))).toMatchObject({ reason: "not_nds" });

    const invalidCode = romBytes();
    invalidCode[0x0c] = 0xff;
    setHeaderCrc(invalidCode);
    expect(await library.importFile(new Blob([invalidCode]))).toMatchObject({ reason: "not_nds" });

    const invalidCrc = romBytes();
    invalidCrc[0x15e] ^= 1;
    expect(await library.importFile(new Blob([invalidCrc]))).toMatchObject({ reason: "corrupt" });

    const invalidSections = romBytes();
    new DataView(invalidSections.buffer).setUint32(0x30, invalidSections.byteLength, true);
    setHeaderCrc(invalidSections);
    expect(await library.importFile(new Blob([invalidSections]))).toMatchObject({ reason: "corrupt" });
  });

  it("accepts the old PassMe title layout with its signature and normal integrity checks", async () => {
    const library = createLibrary(new MemoryBackend());
    const bytes = romBytes("");
    new DataView(bytes.buffer).setUint32(0, 0xea00002e, true);
    bytes.set(new TextEncoder().encode("####"), 0x0c);
    bytes.set(new TextEncoder().encode("PASS"), 0xac);
    setHeaderCrc(bytes);
    expect(imported(await library.importFile(new Blob([bytes]), { label: "Pong" })).cartridge)
      .toMatchObject({ label: "Pong", headerTitle: "", gameCode: "####" });
    bytes[0x15e] ^= 1;
    expect(await library.importFile(new Blob([bytes]))).toMatchObject({ reason: "corrupt" });
    bytes[0xac] = 0;
    setHeaderCrc(bytes);
    expect(await library.importFile(new Blob([bytes]))).toMatchObject({ reason: "not_nds" });
  });

  it.each([false, true])("shares files and saves across the shelf and downloaded titles (OPFS %s)", async (useOpfs) => {
    const backend = new MemoryBackend();
    backend.useOpfs = useOpfs;
    const library = createLibrary(backend);
    const bytes = romBytes();
    const file = new Blob([bytes]);
    const gameId = createHash("sha256").update(bytes).digest("hex");
    const options = { label: "Shop Title", catalogId: "test", expected: { size: file.size, sha256: gameId } };
    const [first, second, card] = await Promise.all([
      library.importDownloaded(file, options), library.importDownloaded(file, options), library.importFile(file, options),
    ]);
    expect(first).toEqual(second);
    expect(first).toMatchObject({ ok: true, title: { label: options.label, catalogId: options.catalogId, gameId } });
    expect(await createLibrary(backend).listDownloaded()).toHaveLength(1);
    expect(backend.store("games").size).toBe(1);
    expect(useOpfs ? backend.opfs.size : backend.store("roms").size).toBe(1);

    const save = await library.writeSave(gameId, saveBytes(7));
    await library.remove(imported(card).cartridge.id, { purge: true });
    expect(await library.list()).toEqual([]);
    expect(await library.readRom(gameId)).toEqual(bytes);
    expect(await library.readSave(gameId)).toEqual(save);
  });

  it("rejects a different catalog release and rolls back an incomplete downloaded install", async () => {
    const backend = new MemoryBackend();
    backend.useOpfs = true;
    const library = createLibrary(backend);
    const file = new Blob([romBytes()]);
    expect(await library.importDownloaded(file, { expected: { size: file.size + 1 } }))
      .toMatchObject({ reason: "corrupt", message: expect.stringContaining("size") });
    expect(await library.importFile(file, { expected: { sha256: "0".repeat(64) } }))
      .toMatchObject({ reason: "corrupt", message: expect.stringContaining("checksum") });
    backend.quotaOnStore = "downloadedTitles";
    expect(await library.importDownloaded(file)).toMatchObject({ reason: "quota" });
    expect(await library.listDownloaded()).toEqual([]);
    expect(await library.list()).toEqual([]);
    expect(backend.store("games").size).toBe(0);
    expect(backend.opfs.size).toBe(0);
  });

  it.each([false, true])("repairs a corrupt or missing ROM and keeps its saves (OPFS %s)", async (useOpfs) => {
    const backend = new MemoryBackend();
    backend.useOpfs = useOpfs;
    const library = createLibrary(backend);
    const bytes = romBytes();
    const file = new Blob([bytes]);
    const { cartridge } = imported(await library.importFile(file));
    const { gameId } = cartridge;
    const store = () => useOpfs ? backend.opfs : backend.store("roms");
    const key = backend.store("games").get(gameId)!.key;
    const save = await library.writeSave(gameId, saveBytes(7));

    const changed = bytes.slice();
    changed[0x4000] ^= 1;
    store().set(key, new Blob([changed]));
    expect(await library.readRom(gameId)).toBeNull();
    expect(imported(await library.importFile(file)).duplicate).toBe(true);
    expect(await library.readRom(gameId)).toEqual(bytes);
    expect(store().has(key)).toBe(false);

    store().clear();
    expect(await library.readRom(gameId)).toBeNull();
    expect(imported(await library.importFile(file)).cartridge.gameId).toBe(gameId);
    expect(await library.readRom(gameId)).toEqual(bytes);
    expect(await library.readSave(gameId)).toEqual(save);
    expect(await library.list()).toContainEqual(cartridge);
  });

  it("keeps just the latest and previous usable save generations", async () => {
    const backend = new MemoryBackend();
    const library = createLibrary(backend);
    const { cartridge: { gameId } } = imported(await library.importFile(new Blob([romBytes()])));
    const data = saveBytes(1);
    const write = library.writeSave(gameId, data);
    data[0] = 99;
    expect(await write).toMatchObject({ generation: 1, data: saveBytes(1) });
    const second = await library.writeSave(gameId, saveBytes(2));
    const third = await library.writeSave(gameId, saveBytes(3));
    expect([second.generation, third.generation]).toEqual([2, 3]);
    expect(await library.readSave(gameId)).toEqual(third);

    const corruptCurrent = () => {
      const key = backend.store("saveHeads").get(gameId)!.current;
      backend.store("saves").get(key)!.data[0] ^= 0xff;
    };
    corruptCurrent();
    expect(await library.readSave(gameId)).toEqual(second);
    expect(await library.writeSave(gameId, saveBytes(4))).toMatchObject({ generation: 4 });
    expect(backend.store("saves").size).toBe(2);
    corruptCurrent();
    expect(await library.readSave(gameId)).toEqual(second);
  });

  it("rolls back a failed save verification and commit", async () => {
    const backend = new MemoryBackend();
    const library = createLibrary(backend);
    const { cartridge: { gameId } } = imported(await library.importFile(new Blob([romBytes()])));
    const original = await library.writeSave(gameId, saveBytes(1));
    backend.damageSaveWrite = true;
    await expect(library.writeSave(gameId, saveBytes(2))).rejects.toMatchObject({ code: "corrupt" });
    backend.damageSaveWrite = false;
    backend.quotaOnStore = "saveHeads";
    await expect(library.writeSave(gameId, saveBytes(2))).rejects.toMatchObject({ name: "LibraryError", code: "quota" });
    expect(await library.readSave(gameId)).toEqual(original);
    expect(backend.store("saves").size).toBe(1);
  });

  it.each(["damaged", "missing"])("rejects a %s first save when there is no previous generation", async (condition) => {
    const backend = new MemoryBackend();
    const library = createLibrary(backend);
    const { cartridge: { gameId } } = imported(await library.importFile(new Blob([romBytes()])));
    await expect(library.readSave(gameId)).resolves.toBeNull();
    await library.writeSave(gameId, saveBytes(1));
    const head = backend.store("saveHeads").get(gameId)!;
    const saves = backend.store("saves");
    if (condition === "missing") saves.delete(head.current);
    else saves.get(head.current)!.data[0] ^= 0xff;

    await expect(library.readSave(gameId)).rejects.toMatchObject({ name: "LibraryError", code: "corrupt" });
    expect(backend.store("saveHeads").get(gameId)).toEqual(head);
  });

  it("returns typed quota and storage failures without publishing partial records", async () => {
    const backend = new MemoryBackend();
    const library = createLibrary(backend);
    const file = new Blob([romBytes()]);
    backend.quotaOnStore = "roms";
    expect(await library.importFile(file)).toMatchObject({ ok: false, reason: "quota" });
    backend.failOpfsWrite = true;
    expect(await library.importFile(file)).toMatchObject({ ok: false, reason: "quota" });
    backend.failOpfsWrite = false;
    backend.useOpfs = true;
    backend.quotaOnStore = "cartridges";
    expect(await library.importFile(file)).toMatchObject({ ok: false, reason: "quota" });
    expect(backend.opfs.size).toBe(0);
    expect(backend.store("games").size).toBe(0);
    expect(await library.list()).toEqual([]);

    backend.quotaOnStore = undefined;
    const { cartridge } = imported(await library.importFile(file));
    backend.quotaOnStore = "artwork";
    await expect(library.setArtwork(cartridge.id, png())).rejects.toMatchObject({ code: "quota" });
    expect(await library.list()).toEqual([cartridge]);
    backend.storageUnavailable = true;
    const unavailable = await library.importFile(file);
    expect(unavailable).toMatchObject({ ok: false, reason: "storage_unavailable" });
    expect(JSON.stringify(unavailable)).not.toContain("Private details");
    await expect(library.list()).rejects.toBeInstanceOf(LibraryError);
  });

  it.each([false, true])("purges game data only after the last reference (OPFS %s)", async (useOpfs) => {
    const backend = new MemoryBackend();
    backend.useOpfs = useOpfs;
    const library = createLibrary(backend);
    const file = new Blob([romBytes()]);
    const { cartridge: first } = imported(await library.importFile(file));
    const { cartridge: second } = imported(await library.importFile(file));
    const { gameId } = first;
    const artworkId = (await library.setArtwork(first.id, png())).artworkId!;
    await library.writeSave(gameId, saveBytes(1));
    const save = await library.writeSave(gameId, saveBytes(2));

    await library.remove(first.id, { purge: true });
    expect(await library.list()).toEqual([second]);
    expect(await library.readRom(gameId)).not.toBeNull();
    expect(await library.readSave(gameId)).toEqual(save);
    expect((await library.readArtwork(artworkId))?.type).toBe("image/png");

    await library.remove(second.id);
    expect(await library.list()).toEqual([]);
    expect(await library.readSave(gameId)).toEqual(save);
    const restored = imported(await library.importFile(file));
    expect(restored.duplicate).toBe(true);
    await library.remove(restored.cartridge.id, { purge: true });
    expect(await library.readRom(gameId)).toBeNull();
    expect(await library.readSave(gameId)).toBeNull();
    expect(await library.readArtwork(artworkId)).toBeNull();
    expect(backend.store("saves").size + backend.store("roms").size + backend.opfs.size).toBe(0);
  });

  it("can retry OPFS cleanup after a purge commits", async () => {
    const backend = new MemoryBackend();
    backend.useOpfs = true;
    const library = createLibrary(backend);
    const { cartridge } = imported(await library.importFile(new Blob([romBytes()])));
    backend.failOpfsDelete = true;
    await expect(library.remove(cartridge.id, { purge: true })).rejects.toMatchObject({ code: "storage_unavailable" });
    expect(await library.readRom(cartridge.gameId)).toBeNull();
    backend.failOpfsDelete = false;
    await library.remove(cartridge.id, { purge: true });
    expect(backend.opfs.size).toBe(0);
  });

  it("imports valid raw save sizes and exports unwrapped bytes", async () => {
    const library = createLibrary(new MemoryBackend());
    const { cartridge: { gameId } } = imported(await library.importFile(new Blob([romBytes()])));
    expect(await library.exportSave(gameId)).toBeNull();
    const incoming = saveBytes(5, 1024);
    expect(await library.importSave(gameId, new Blob([incoming]))).toMatchObject({ generation: 1, data: incoming });
    const exported = await library.exportSave(gameId);
    expect(exported?.type).toBe("application/octet-stream");
    expect(new Uint8Array(await exported!.arrayBuffer())).toEqual(incoming);

    await expect(library.importSave(gameId, new Blob([saveBytes(4, 768)]))).rejects.toMatchObject({ code: "invalid_save" });
    await expect(library.importSave(gameId, new Blob([saveBytes(4, 256)]))).rejects.toMatchObject({ code: "invalid_save" });
    await library.writeSave(gameId, saveBytes(3, 768));
    expect(await library.importSave(gameId, new Blob([saveBytes(2, 768)]))).toMatchObject({ generation: 3, data: saveBytes(2, 768) });
  });

  it("rejects mismatched image content and oversized artwork", async () => {
    const library = createLibrary(new MemoryBackend());
    const { cartridge: { id } } = imported(await library.importFile(new Blob([romBytes()])));
    await expect(library.setArtwork(id, new Blob(["text"], { type: "image/png" }))).rejects.toMatchObject({ code: "invalid_artwork" });
    const oversized = png();
    Object.defineProperty(oversized, "size", { value: 4 * 1024 * 1024 + 1 });
    await expect(library.setArtwork(id, oversized)).rejects.toMatchObject({ code: "invalid_artwork" });
    const withJpeg = await library.setArtwork(id, new Blob([Uint8Array.of(0xff, 0xd8, 0xff)]));
    expect((await library.readArtwork(withJpeg.artworkId!))?.type).toBe("image/jpeg");
    const withWebP = await library.setArtwork(id, new Blob(["RIFF0000WEBP"]));
    expect((await library.readArtwork(withWebP.artworkId!))?.type).toBe("image/webp");
    expect(await library.readArtwork(withJpeg.artworkId!)).toBeNull();
  });

  it("serializes concurrent imports and saves across library instances", async () => {
    const backend = new MemoryBackend();
    backend.useOpfs = true;
    const a = createLibrary(backend);
    const b = createLibrary(backend);
    const file = new Blob([romBytes()]);
    const [first, second] = (await Promise.all([a.importFile(file), b.importFile(file)])).map(imported);
    expect([first.duplicate, second.duplicate].sort()).toEqual([false, true]);
    expect(backend.opfs.size).toBe(1);
    const { gameId } = first.cartridge;
    const saves = await Promise.all([a.writeSave(gameId, saveBytes(1)), b.writeSave(gameId, saveBytes(2))]);
    expect(saves.map((save) => save.generation).sort()).toEqual([1, 2]);
    expect(await a.readSave(gameId)).toEqual(saves.find((save) => save.generation === 2));
  });

  it("provides a lazy singleton and handles missing browser storage APIs", async () => {
    vi.stubGlobal("indexedDB", undefined);
    vi.stubGlobal("navigator", undefined);
    try {
      const library = getLibrary();
      expect(library).toBe(getLibrary());
      await expect(library.list()).rejects.toMatchObject({ code: "storage_unavailable" });
      expect(await library.usage()).toEqual({ usedBytes: 0, quotaBytes: null, persisted: false, canRequestPersistence: false });
      expect(await library.requestPersistence()).toBe(false);
    } finally {
      vi.unstubAllGlobals();
    }
    const injected = createLibrary(new MemoryBackend());
    expect(await injected.usage()).toEqual({ usedBytes: 12, quotaBytes: 34, persisted: false, canRequestPersistence: true });
    expect(await injected.requestPersistence()).toBe(true);
  });
});
