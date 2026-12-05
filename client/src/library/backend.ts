import type { CartridgeRecord, DownloadedTitle, SaveRecord, StorageUsage } from "./types";

export interface StoredRom {
  key: string;
  location: "opfs" | "indexeddb";
  checksum: string;
  size: number;
}

export interface StoredSave extends SaveRecord {
  checksum: string;
}

export interface SaveHead {
  current: string;
  previous?: string;
  generation: number;
}

export interface LibraryStores {
  cartridges: CartridgeRecord;
  downloadedTitles: DownloadedTitle;
  games: StoredRom;
  /** ArrayBuffer (WebKit cannot store Blobs in private/ephemeral IndexedDB); Blob from older builds. */
  roms: Blob | ArrayBuffer;
  artwork: { id: string; gameId: string; blob?: Blob; bytes?: ArrayBuffer; type?: string };
  saves: StoredSave;
  saveHeads: SaveHead;
  opfsGarbage: { id: string; key: string };
}

export type LibraryStore = keyof LibraryStores;

export interface LibraryTransaction {
  get<S extends LibraryStore>(store: S, key: string): Promise<LibraryStores[S] | undefined>;
  all<S extends LibraryStore>(store: S): Promise<LibraryStores[S][]>;
  forGame<S extends "cartridges" | "artwork">(store: S, gameId: string): Promise<LibraryStores[S][]>;
  put<S extends LibraryStore>(store: S, key: string, value: LibraryStores[S]): Promise<void>;
  delete(store: LibraryStore, key: string): Promise<void>;
}

/** Transaction callbacks may only await transaction requests. A throw rolls back all writes. */
export interface LibraryBackend {
  transaction<T>(
    stores: readonly LibraryStore[],
    mode: "readonly" | "readwrite",
    run: (tx: LibraryTransaction) => Promise<T>,
  ): Promise<T>;
  /** A new, unique key. Returns false if OPFS cannot be used. */
  writeOpfs(key: string, blob: Blob): Promise<boolean>;
  readOpfs(key: string): Promise<Blob | null>;
  deleteOpfs(key: string): Promise<void>;
  usage(): Promise<StorageUsage>;
  requestPersistence(): Promise<boolean>;
}

export function hasErrorName(error: unknown, name: string): boolean {
  return typeof error === "object" && error !== null && "name" in error && error.name === name;
}
