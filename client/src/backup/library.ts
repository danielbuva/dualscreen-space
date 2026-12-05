import { artworkBlob, MAX_ARTWORK_SIZE } from "../library/artwork";
import type { LibraryBackend, StoredRom, StoredSave } from "../library/backend";
import { createBrowserBackend } from "../library/browser";
import { MIN_ADVANCE_ROM_SIZE } from "../library/gba";
import { MAX_ROM_SIZE } from "../library/nds";
import { readCartridgeHeader } from "../library/rom";
import type { CartridgeRecord } from "../library/types";
import { uuid } from "../util/uuid";
import { integer, list, record, requireBackup, str, verifyPart, type BackupReader, type BackupWriter, type Part } from "./binary";

const MAX_GAMES = 2048;
const MAX_ITEMS = 8192;
const MAX_GAME_ARTWORK_BYTES = 64 * 1024 * 1024;
const MAX_SAVE_BYTES = 16 * 1024 * 1024;
const gameIdPattern = /^[a-f0-9]{64}$/;
const itemIdPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const backend = createBrowserBackend();

interface RestoredSave {
  part: Part;
  generation: number;
  updatedAt: number;
}

interface RestoredGame {
  gameId: string;
  rom: Part;
  cartridges: CartridgeRecord[];
  artwork: { id: string; part: Part }[];
  saves: RestoredSave[];
}

function readCartridge(input: unknown, gameId: string, romSize: number): CartridgeRecord {
  const card = record(input);
  const { kind, platform } = card;
  requireBackup((kind === "nds" || kind === "gba") && card.gameId === gameId && card.romSize === romSize);
  requireBackup(platform === undefined || platform === kind);
  return {
    id: str(card.id, itemIdPattern), gameId, romSize, kind,
    ...(kind === "gba" || platform !== undefined ? { platform: kind } : {}),
    label: str(card.label, /^[^\r\n]{1,40}$/),
    labelColor: str(card.labelColor, /^#[\da-f]{6}$/i),
    headerTitle: str(card.headerTitle, /^[ -~]{0,12}$/),
    gameCode: str(card.gameCode, /^[ -~]{4}$/),
    artworkId: card.artworkId === undefined ? undefined : str(card.artworkId, itemIdPattern),
    createdAt: integer(card.createdAt),
    lastPlayedAt: card.lastPlayedAt === undefined ? undefined : integer(card.lastPlayedAt),
  };
}

async function checkHeader(blob: Blob, cartridges: CartridgeRecord[], message: string) {
  const header = await readCartridgeHeader(blob, cartridges[0]?.kind);
  requireBackup(header.ok && cartridges.every((card) =>
    card.kind === header.platform && card.headerTitle === header.title && card.gameCode === header.gameCode), message);
}

function unique(ids: string[]): void {
  requireBackup(new Set(ids).size === ids.length, "The backup contains duplicate library records.");
}

async function addSave(writer: BackupWriter, gameId: string, save: StoredSave | undefined) {
  requireBackup(save?.gameId === gameId && save.data instanceof Uint8Array
    && save.data.byteLength > 0 && save.data.byteLength <= MAX_SAVE_BYTES, "A local save is incomplete or too large.");
  return {
    file: await writer.add(new Blob([new Uint8Array(save.data)]), str(save.checksum, gameIdPattern)),
    generation: integer(save.generation, 1),
    updatedAt: integer(save.updatedAt),
  };
}

export async function exportLibrary(writer: BackupWriter, storage: LibraryBackend = backend) {
  const games = await storage.transaction(["games"], "readonly", (tx) => tx.all("games"));
  requireBackup(games.length <= MAX_GAMES, "The library has too many games for a single backup.");
  const entries = [];
  for (const game of games) {
    const gameId = str(game.checksum, gameIdPattern);
    const snapshot = await storage.transaction(
      ["games", "roms", "cartridges", "artwork", "saveHeads", "saves"], "readonly", async (tx) => {
        requireBackup((await tx.get("games", gameId))?.key === game.key, "The library changed during backup. Try again.");
        const head = await tx.get("saveHeads", gameId);
        return {
          bytes: game.location === "indexeddb" ? await tx.get("roms", game.key) : undefined,
          cartridges: await tx.forGame("cartridges", gameId),
          artwork: await tx.forGame("artwork", gameId),
          saves: head ? [
            await tx.get("saves", head.current),
            ...(head.previous ? [await tx.get("saves", head.previous)] : []),
          ] : [],
        };
      },
    );
    const bytes = game.location === "opfs" ? await storage.readOpfs(game.key) : snapshot.bytes;
    const blob = bytes instanceof ArrayBuffer ? new Blob([bytes]) : bytes;
    requireBackup(blob instanceof Blob && blob.size === game.size, "A local game file is missing or damaged.");
    const cartridges = snapshot.cartridges.map((card) => readCartridge(card, gameId, blob.size));
    await checkHeader(blob, cartridges, "A local game file is damaged.");
    const rom = await writer.add(blob, gameId);
    const artwork = [];
    let artworkBytes = 0;
    for (const image of snapshot.artwork) {
      const blob = image.blob ?? (image.bytes && new Blob([image.bytes]));
      requireBackup(blob, "Local cartridge artwork is missing.");
      artworkBytes += blob.size;
      requireBackup(artworkBytes <= MAX_GAME_ARTWORK_BYTES, "A game's artwork exceeds the backup limit.");
      const file = await writer.add(await artworkBlob(blob));
      artwork.push({ id: str(image.id, itemIdPattern), file });
    }
    const saves = [];
    for (const save of snapshot.saves) saves.push(await addSave(writer, gameId, save));
    entries.push({ gameId, rom, cartridges, artwork, saves });
  }
  requireBackup(entries.reduce((count, game) => count + game.cartridges.length + game.artwork.length, 0) <= MAX_ITEMS,
    "The library has too many cards or images for a single backup.");
  return entries;
}

export async function checkLibrary(reader: BackupReader, input: unknown) {
  const games = list(input, MAX_GAMES).map((entry): RestoredGame => {
    const game = record(entry);
    const gameId = str(game.gameId, gameIdPattern);
    const rom = reader.take(game.rom, MAX_ROM_SIZE, MIN_ADVANCE_ROM_SIZE);
    requireBackup(rom.checksum === gameId);
    const cartridges = list(game.cartridges, MAX_ITEMS).map((card) => readCartridge(card, gameId, rom.blob.size));
    const artwork = list(game.artwork, MAX_ITEMS).map((value) => {
      const image = record(value);
      return { id: str(image.id, itemIdPattern), part: reader.take(image.file, MAX_ARTWORK_SIZE) };
    });
    const saves = list(game.saves, 2).map((value) => {
      const save = record(value);
      return { part: reader.take(save.file, MAX_SAVE_BYTES), generation: integer(save.generation, 1), updatedAt: integer(save.updatedAt) };
    });
    requireBackup(artwork.reduce((bytes, image) => bytes + image.part.blob.size, 0) <= MAX_GAME_ARTWORK_BYTES,
      "A game's artwork exceeds the backup limit.");
    requireBackup(saves.length < 2 || saves[0].generation > saves[1].generation);
    const imageIds = new Set(artwork.map((image) => image.id));
    requireBackup(cartridges.every(({ artworkId }) => !artworkId || imageIds.has(artworkId)));
    return { gameId, rom, cartridges, artwork, saves };
  });
  const cards = games.flatMap((game) => game.cartridges.map((card) => card.id));
  const images = games.flatMap((game) => game.artwork.map((image) => image.id));
  requireBackup(cards.length + images.length <= MAX_ITEMS);
  unique(games.map((game) => game.gameId));
  unique(cards);
  unique(images);
  for (const game of games) {
    await checkHeader(game.rom.blob, game.cartridges, "A game header in the backup is invalid.");
    await verifyPart(game.rom);
    for (const save of game.saves) await verifyPart(save.part);
    for (const image of game.artwork) {
      await verifyPart(image.part);
      image.part.blob = await artworkBlob(image.part.blob);
    }
  }
  return games;
}

async function matchesRom(bytes: Blob | ArrayBuffer | null | undefined, rom: Part) {
  const blob = bytes instanceof ArrayBuffer ? new Blob([bytes]) : bytes;
  return blob instanceof Blob && blob.size === rom.blob.size &&
    await verifyPart({ blob, checksum: rom.checksum }).then(() => true, () => false);
}

async function installGame(storage: LibraryBackend, game: RestoredGame, opfsAllowed: boolean) {
  const { gameId, rom } = game;
  const { existing, indexedBytes } = await storage.transaction(["games", "roms"], "readonly", async (tx) => {
    const existing = await tx.get("games", gameId);
    const indexedBytes = existing?.location === "indexeddb" ? await tx.get("roms", existing.key) : undefined;
    return { existing, indexedBytes };
  });
  const localBytes = existing?.location === "opfs" ? await storage.readOpfs(existing.key) : indexedBytes;
  const canKeep = existing?.checksum === gameId && existing.size === rom.blob.size && await matchesRom(localBytes, rom);
  let staged: StoredRom | undefined;
  let romBytes: ArrayBuffer | undefined;
  if (!canKeep) {
    // Repairs stage under a new key so the current file stays intact until commit.
    const opfsKey = existing ? uuid() : `restore-${gameId}`;
    const interrupted = opfsAllowed && !existing ? await storage.readOpfs(opfsKey) : null;
    const canReuse = await matchesRom(interrupted, rom);
    const onDisk = canReuse || (opfsAllowed && await storage.writeOpfs(opfsKey, rom.blob));
    if (!onDisk) romBytes = await rom.blob.arrayBuffer();
    staged = { key: onDisk ? opfsKey : uuid(), location: onDisk ? "opfs" : "indexeddb", checksum: gameId, size: rom.blob.size };
  }
  try {
    const artwork = await Promise.all(game.artwork.map(async ({ id, part }) => ({
      id, gameId, bytes: await part.blob.arrayBuffer(), type: part.blob.type,
    })));
    const saves = await Promise.all(game.saves.map(async ({ part, generation, updatedAt }) => ({
      key: uuid(),
      save: { gameId, data: new Uint8Array(await part.blob.arrayBuffer()), checksum: part.checksum, generation, updatedAt },
    })));
    const keptSave = await storage.transaction(
      ["games", "roms", "cartridges", "artwork", "saves", "saveHeads"], "readwrite", async (tx) => {
        const current = await tx.get("games", gameId);
        requireBackup(current?.key === existing?.key, "The library changed during restore. Select the same backup to continue.");
        if (staged) {
          if (romBytes) await tx.put("roms", staged.key, romBytes);
          await tx.put("games", gameId, staged);
          if (existing?.location === "indexeddb") await tx.delete("roms", existing.key);
        }
        const localArtwork = new Set<string>();
        for (const image of artwork) {
          const localImage = await tx.get("artwork", image.id);
          if (!localImage) await tx.put("artwork", image.id, image);
          if (!localImage || localImage.gameId === gameId) localArtwork.add(image.id);
        }
        for (const card of game.cartridges) {
          if (await tx.get("cartridges", card.id)) continue;
          const artworkId = card.artworkId && localArtwork.has(card.artworkId) ? card.artworkId : undefined;
          await tx.put("cartridges", card.id, { ...card, artworkId });
        }
        const head = await tx.get("saveHeads", gameId);
        if (!head && saves.length) {
          const [current, previous] = saves;
          for (const { key, save } of saves) await tx.put("saves", key, save);
          await tx.put("saveHeads", gameId, { current: current.key, previous: previous?.key, generation: current.save.generation });
        }
        return !!head && !!saves.length;
      },
    );
    if (staged) {
      staged = undefined;
      if (existing?.location === "opfs") await storage.deleteOpfs(existing.key).catch(() => {});
    }
    return keptSave;
  } finally {
    if (staged?.location === "opfs") await storage.deleteOpfs(staged.key).catch(() => {});
  }
}

/** Each game commits in one local transaction. Reapplying an archive keeps all local saves. */
export async function restoreLibrary(games: RestoredGame[], storage: LibraryBackend = backend, locks = globalThis.navigator?.locks) {
  let keptSaves = 0;
  for (const game of games) {
    // A stable staging filename makes an interrupted OPFS copy reusable. Web Locks prevent
    // another restore from replacing that file during the commit. Plain HTTP uses IndexedDB.
    const kept = locks
      ? await locks.request(`dualscreen-restore-${game.gameId}`, () => installGame(storage, game, true))
      : await installGame(storage, game, false);
    if (kept) keptSaves++;
  }
  return keptSaves;
}

export function parseSlot(input: unknown, games: RestoredGame[]) {
  if (input === null || input === undefined) return null;
  const id = str(input, itemIdPattern);
  requireBackup(games.some(({ cartridges }) => cartridges.some((card) => card.id === id)));
  return id;
}
