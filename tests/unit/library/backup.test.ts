import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { BackupWriter, readBackup } from "../../../client/src/backup/binary";
import { checkLibrary, exportLibrary, restoreLibrary } from "../../../client/src/backup/library";
import { createLibrary } from "../../../client/src/library";
import { sha256BlobHex } from "../../../client/src/util/sha256";
import { advanceTestRom } from "../../fixtures/advance";
import { MemoryBackend } from "./memoryBackend";

const rom = new Blob([readFileSync(new URL("../../fixtures/roms/dist/dual-screen-input.nds", import.meta.url))]);
const lockManager = {
  request: (_name: string, run: () => Promise<unknown>) => run(),
} as unknown as LockManager;

async function importGame(backend: MemoryBackend, file = rom) {
  const result = await createLibrary(backend).importFile(file);
  if (!result.ok) throw new Error(result.message);
  return result.cartridge;
}

async function archive(backend: MemoryBackend) {
  const writer = new BackupWriter();
  const games = await exportLibrary(writer, backend);
  return writer.finish({ games });
}

async function inspect(file: Blob) {
  const reader = await readBackup(file);
  const games = await checkLibrary(reader, reader.manifest.games);
  reader.finish();
  return games;
}

describe("device backup binary library", () => {
  it("uses the same digest for multiple whole chunks and the final partial block", async () => {
    const data = new Uint8Array(2 * 1024 ** 2 + 61);
    for (let i = 0; i < data.length; i++) data[i] = i * 31;
    expect(await sha256BlobHex(new Blob([data]))).toBe(createHash("sha256").update(data).digest("hex"));
  });

  it("round-trips a ROM, artwork, duplicate carts, and both save generations from legacy storage", async () => {
    const from = new MemoryBackend();
    const first = await importGame(from);
    const second = await importGame(from);
    const lib = createLibrary(from);
    const savedRom = from.store("games").get(first.gameId)!;
    from.store("roms").set(savedRom.key, rom); // Old IndexedDB stored Blobs.
    const renamed = await lib.update(first.id, { label: "My copy", labelColor: "#abc123", lastPlayedAt: 1234 });
    const png = new Blob([Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10])], { type: "image/png" });
    const withArt = await lib.setArtwork(second.id, png);
    from.store("artwork").set(withArt.artworkId!, { id: withArt.artworkId!, gameId: first.gameId, blob: png });
    const previous = await lib.writeSave(first.gameId, Uint8Array.of(1, 2));
    const current = await lib.writeSave(first.gameId, Uint8Array.of(3, 4));

    const to = new MemoryBackend();
    to.useOpfs = true;
    const games = await inspect(await archive(from));
    expect(games).toHaveLength(1);
    await expect(restoreLibrary(games, to, lockManager)).resolves.toBe(0);
    expect(to.opfs.size).toBe(1);
    const restored = createLibrary(to);
    expect(await restored.list()).toEqual(expect.arrayContaining([renamed, withArt]));
    expect((await restored.readRom(first.gameId))?.buffer).toEqual(await rom.arrayBuffer());
    expect(await (await restored.readArtwork(withArt.artworkId!))?.arrayBuffer()).toEqual(await png.arrayBuffer());
    expect(await restored.readSave(first.gameId)).toEqual(current);
    const head = to.store("saveHeads").get(first.gameId)!;
    expect(to.store("saves").get(head.previous!)).toMatchObject(previous);

    await restored.writeSave(first.gameId, Uint8Array.of(9, 9));
    const after = to.store("saveHeads").get(first.gameId);
    const installedRom = to.store("games").get(first.gameId);
    await expect(restoreLibrary(games, to, lockManager)).resolves.toBe(1);
    expect(await restored.list()).toHaveLength(2);
    expect(to.store("games").get(first.gameId)).toEqual(installedRom);
    expect(to.store("saveHeads").get(first.gameId)).toEqual(after);
    expect((await restored.readSave(first.gameId))?.data).toEqual(Uint8Array.of(9, 9));
  });

  it("round-trips an Advance cartridge smaller than a dual-screen header limit and both of its save generations", async () => {
    const from = new MemoryBackend();
    from.useOpfs = true;
    const bytes = advanceTestRom();
    const card = await importGame(from, new File([bytes], "advance.gba"));
    const original = createLibrary(from);
    const previous = await original.writeSave(card.gameId, Uint8Array.of(1));
    const current = await original.writeSave(card.gameId, Uint8Array.of(2));

    const games = await inspect(await archive(from));
    const to = new MemoryBackend();
    await expect(restoreLibrary(games, to, lockManager)).resolves.toBe(0);
    const restored = createLibrary(to);
    expect(await restored.list()).toEqual([expect.objectContaining({ id: card.id, kind: "gba", platform: "gba" })]);
    expect(await restored.readRom(card.gameId)).toEqual(bytes);
    expect(await restored.readSave(card.gameId)).toEqual(current);
    const head = to.store("saveHeads").get(card.gameId)!;
    expect(to.store("saves").get(head.previous!)).toMatchObject(previous);
  });

  it.each(["indexeddb", "opfs"])("repairs a missing or damaged %s game file and keeps its local save", async (location) => {
    const from = new MemoryBackend();
    const card = await importGame(from);
    const { gameId } = card;
    await createLibrary(from).writeSave(gameId, Uint8Array.of(1));
    const games = await inspect(await archive(from));
    const to = new MemoryBackend();
    to.useOpfs = location === "opfs";
    await restoreLibrary(games, to, lockManager);

    const library = createLibrary(to);
    const save = await library.writeSave(gameId, Uint8Array.of(2));
    const damagedKey = to.store("games").get(gameId)!.key;
    if (to.useOpfs) {
      const damaged = new Uint8Array(await rom.arrayBuffer());
      damaged[damaged.length - 1] ^= 0xff; // Same size and header, different checksum.
      to.opfs.set(damagedKey, new Blob([damaged]));
    } else {
      to.store("roms").delete(damagedKey);
    }
    await expect(library.readRom(gameId)).resolves.toBeNull();

    await expect(restoreLibrary(games, to, lockManager)).resolves.toBe(1);
    const restoredRom = await library.readRom(gameId);
    expect(restoredRom).not.toBeNull();
    expect(restoredRom?.buffer).toEqual(await rom.arrayBuffer());
    if (to.useOpfs) expect(to.opfs.has(damagedKey)).toBe(false);
    expect(await library.readSave(gameId)).toEqual(save);
    expect(await library.list()).toEqual([expect.objectContaining({ id: card.id })]);
  });

  it("rejects changed or trailing payloads and unsupported versions", async () => {
    const from = new MemoryBackend();
    await importGame(from);
    const valid = await archive(from);
    const damaged = new Uint8Array(await valid.arrayBuffer());
    damaged[damaged.length - 1] ^= 0xff;
    await expect(inspect(new Blob([damaged]))).rejects.toThrow("damaged");
    await expect(inspect(new Blob([valid, "tail"]))).rejects.toThrow("unexpected");
    const version = new Uint8Array(await valid.arrayBuffer());
    new DataView(version.buffer).setUint32(8, 99);
    await expect(inspect(new Blob([version]))).rejects.toThrow("unsupported");
  });

  it("cleans up a failed stage, preserves earlier durable data, and retries with the same file", async () => {
    const from = new MemoryBackend();
    const card = await importGame(from);
    await createLibrary(from).writeSave(card.gameId, Uint8Array.of(17));
    const games = await inspect(await archive(from));

    const to = new MemoryBackend();
    to.useOpfs = true;
    to.quotaOnStore = "saves";
    await expect(restoreLibrary(games, to, lockManager)).rejects.toMatchObject({ name: "QuotaExceededError" });
    expect(to.opfs.size).toBe(0);
    expect(await createLibrary(to).list()).toEqual([]);

    to.quotaOnStore = undefined;
    const staged = `restore-${card.gameId}`;
    to.opfs.set(staged, rom); // Simulate the tab stopping after closing its OPFS copy.
    to.failOpfsWrite = true;
    await expect(restoreLibrary(games, to, lockManager)).resolves.toBe(0);
    expect(to.store("games").get(card.gameId)?.key).toBe(staged);
    expect((await createLibrary(to).readSave(card.gameId))?.data).toEqual(Uint8Array.of(17));
    expect(to.opfs.size).toBe(1);
  });
});
