import { OPFS_ROM_HINT } from "../device/keys";
import { hasErrorName } from "./backend";
import type { LibraryBackend, LibraryStore, LibraryStores, LibraryTransaction } from "./backend";

export const DATABASE_NAME = "dualscreen-library";
export const ROM_DIRECTORY = "dualscreen-roms";
const STORES = ["cartridges", "games", "roms", "artwork", "saves", "saveHeads", "opfsGarbage", "downloadedTitles"] as const;

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function transactionView(transaction: IDBTransaction): LibraryTransaction {
  return {
    get<S extends LibraryStore>(store: S, key: string) {
      return requestResult<LibraryStores[S] | undefined>(transaction.objectStore(store).get(key));
    },
    all<S extends LibraryStore>(store: S) {
      return requestResult<LibraryStores[S][]>(transaction.objectStore(store).getAll());
    },
    forGame<S extends "cartridges" | "artwork">(store: S, gameId: string) {
      return requestResult<LibraryStores[S][]>(transaction.objectStore(store).index("gameId").getAll(gameId));
    },
    async put(store, key, value) {
      await requestResult(transaction.objectStore(store).put(value, key));
    },
    async delete(store, key) {
      await requestResult(transaction.objectStore(store).delete(key));
    },
  };
}

function storageManager(): StorageManager | undefined {
  try { return globalThis.navigator?.storage; }
  catch { return undefined; }
}

async function romDirectory(create: boolean): Promise<FileSystemDirectoryHandle | null> {
  const storage = storageManager();
  if (typeof storage?.getDirectory !== "function") return null;
  const root = await storage.getDirectory();
  return root.getDirectoryHandle(ROM_DIRECTORY, { create });
}

export function createBrowserBackend(): LibraryBackend {
  let connection: Promise<IDBDatabase> | undefined;

  function openDatabase(): Promise<IDBDatabase> {
    connection ??= new Promise<IDBDatabase>((resolve, reject) => {
      const factory = globalThis.indexedDB;
      if (typeof factory?.open !== "function") throw new Error("IndexedDB is unavailable.");
      const request = factory.open(DATABASE_NAME, 2);
      let blocked = false;
      request.onblocked = () => {
        blocked = true;
        reject(new Error("The local library database is blocked."));
      };
      request.onupgradeneeded = () => {
        for (const store of STORES) {
          if (request.result.objectStoreNames.contains(store)) continue;
          const objectStore = request.result.createObjectStore(store);
          if (store === "cartridges" || store === "artwork") objectStore.createIndex("gameId", "gameId");
        }
      };
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const database = request.result;
        if (blocked) {
          database.close();
          return;
        }
        database.onversionchange = () => {
          connection = undefined;
          database.close();
        };
        database.onclose = () => { connection = undefined; };
        resolve(database);
      };
    }).catch((error: unknown) => {
      connection = undefined;
      throw error;
    });
    return connection;
  }

  return {
    async transaction(stores, mode, run) {
      const database = await openDatabase();
      const transaction = mode === "readwrite"
        ? database.transaction([...stores], mode, { durability: "strict" })
        : database.transaction([...stores], mode);
      const finished = new Promise<void>((resolve, reject) => {
        transaction.oncomplete = () => resolve();
        transaction.onabort = () => reject(transaction.error);
      });
      // A request and its transaction can fail in the same event dispatch.
      void finished.catch(() => {});
      try {
        const result = await run(transactionView(transaction));
        await finished;
        return result;
      } catch (error) {
        try { transaction.abort(); } catch { /* The transaction already finished. */ }
        await finished.catch(() => {});
        throw error;
      }
    },

    async writeOpfs(key, blob) {
      let directory: FileSystemDirectoryHandle | null = null;
      let stream: FileSystemWritableFileStream | undefined;
      try {
        directory = await romDirectory(true);
        if (!directory) return false;
        // Record possible files even if this tab stops before publishing the library record.
        try { localStorage.setItem(OPFS_ROM_HINT, "1"); } catch { /* The library can still work without localStorage. */ }
        const file = await directory.getFileHandle(key, { create: true });
        stream = await file.createWritable();
        await stream.write(blob);
        await stream.close();
        return true;
      } catch (error) {
        await stream?.abort().catch(() => {});
        await directory?.removeEntry(key).catch(() => {});
        if (hasErrorName(error, "QuotaExceededError")) throw error;
        return false;
      }
    },

    async readOpfs(key) {
      try {
        const directory = await romDirectory(false);
        if (!directory) return null;
        const file = await directory.getFileHandle(key);
        return await file.getFile();
      } catch {
        return null;
      }
    },

    async deleteOpfs(key) {
      try {
        const directory = await romDirectory(false);
        if (!directory) throw new Error("The ROM directory is unavailable.");
        await directory.removeEntry(key);
      } catch (error) {
        if (!hasErrorName(error, "NotFoundError")) throw error;
      }
    },

    async usage() {
      const storage = storageManager();
      const [estimate, persisted] = await Promise.allSettled([storage?.estimate?.(), storage?.persisted?.()]);
      const measured = estimate.status === "fulfilled" ? estimate.value : undefined;
      return { usedBytes: measured?.usage ?? 0, quotaBytes: measured?.quota ?? null,
        persisted: persisted.status === "fulfilled" && persisted.value === true,
        canRequestPersistence: typeof storage?.persist === "function" };
    },

    async requestPersistence() {
      try { return await storageManager()?.persist?.() === true; }
      catch { return false; }
    },
  };
}
