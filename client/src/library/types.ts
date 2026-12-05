/**
 * Local game library contracts. Everything here lives only in the user's
 * browser (IndexedDB / OPFS). Nothing in this module may ever be sent over the
 * network, logged, or included in multiplayer traffic.
 */

/** Stable identity of a game file: lowercase hex SHA-256 of the ROM bytes. */
export type GameId = string;

export type CartridgePlatform = "nds" | "gba";
export type CartridgeKind = CartridgePlatform;

export const ADVANCE_MODEL_MESSAGE = "Advance cartridges need a DualScreen or DualScreen Lite.";

/** A virtual cartridge the user owns. Several cartridges may point at one game. */
export interface CartridgeRecord {
  /** Random id of this physical cartridge (survives renames / re-imports). */
  id: string;
  gameId: GameId;
  kind: CartridgeKind;
  /** Older records default to the dual-screen cartridge format. */
  platform?: CartridgePlatform;
  /** User-editable label text (defaults to the header title, local only). */
  label: string;
  /** Label colour (CSS hex) for the neutral default label design. */
  labelColor: string;
  /** Id of user-provided artwork blob, if any. */
  artworkId?: string;
  /** From the ROM header; never leaves the browser. */
  headerTitle: string;
  gameCode: string;
  romSize: number;
  createdAt: number;
  lastPlayedAt?: number;
}

export interface SaveRecord {
  gameId: GameId;
  data: Uint8Array;
  updatedAt: number;
  /** Monotonic; each write keeps the previous generation as a backup. */
  generation: number;
}

/** An icon on the Camera menu, keyed by the same game hash as its saves. */
export interface DownloadedTitle {
  gameId: GameId;
  label: string;
  catalogId?: string;
  createdAt: number;
}

export interface ImportDetails {
  label?: string;
  expected?: { platform?: CartridgePlatform; size?: number; sha256?: string };
}

export type ImportFailure =
  { ok: false; reason: "not_nds" | "not_gba" | "unsupported_platform" | "too_large" | "corrupt" | "quota" | "storage_unavailable"; message: string };

export type ImportResult =
  | { ok: true; cartridge: CartridgeRecord; duplicate: boolean }
  | ImportFailure;

export type DownloadResult = { ok: true; title: DownloadedTitle } | ImportFailure;

export interface StorageUsage {
  usedBytes: number;
  quotaBytes: number | null;
  /** navigator.storage.persisted(): false means the browser may evict data. */
  persisted: boolean;
  canRequestPersistence: boolean;
}

export type LibraryErrorCode = "quota" | "storage_unavailable" | "not_found" | "invalid_save" | "invalid_artwork" | "corrupt";

export class LibraryError extends Error {
  constructor(readonly code: LibraryErrorCode, message: string) {
    super(message);
    this.name = "LibraryError";
  }
}

export interface GameLibrary {
  list(): Promise<CartridgeRecord[]>;
  importFile(file: Blob & { name?: string }, details?: ImportDetails): Promise<ImportResult>;
  listDownloaded(): Promise<DownloadedTitle[]>;
  importDownloaded(file: Blob & { name?: string }, details?: ImportDetails & { catalogId?: string }): Promise<DownloadResult>;
  /** ROM bytes, or null if the stored file is missing/corrupt (UI offers re-import). */
  readRom(gameId: GameId): Promise<Uint8Array | null>;
  update(cartridgeId: string, patch: Partial<Pick<CartridgeRecord, "label" | "labelColor" | "artworkId" | "lastPlayedAt">>): Promise<CartridgeRecord>;
  setArtwork(cartridgeId: string, blob: Blob): Promise<CartridgeRecord>;
  /** Look up the blob by CartridgeRecord.artworkId. */
  readArtwork(id: string): Promise<Blob | null>;
  /** Removes the cartridge; the game file and saves are kept unless `purge`. */
  remove(cartridgeId: string, opts?: { purge?: boolean }): Promise<void>;
  readSave(gameId: GameId): Promise<SaveRecord | null>;
  /** Atomic: the previous generation is kept until the new one is durable. */
  writeSave(gameId: GameId, data: Uint8Array): Promise<SaveRecord>;
  exportSave(gameId: GameId): Promise<Blob | null>;
  importSave(gameId: GameId, file: Blob): Promise<SaveRecord>;
  usage(): Promise<StorageUsage>;
  requestPersistence(): Promise<boolean>;
}
