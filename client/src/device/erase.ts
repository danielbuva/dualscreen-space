import { ROOM_PREFERENCE_KEY } from "../environments/preference";
import { PRODUCT_NAME } from "../brand";
import { GRAPHICS_KEY } from "../graphics/policy";
import { hasErrorName } from "../library/backend";
import { createBrowserBackend, DATABASE_NAME, ROM_DIRECTORY } from "../library/browser";
import { useStore } from "../store/profile";
import {
  FLIPBOOK_SESSION_KEY, HARDWARE_FEEDBACK_KEY, HOME_SCREEN_HINT_KEY, OPFS_ROM_HINT, PRIVATE_SAFETY_PREFIX, RELAY_DEVICE_KEY, STUDIO_VOTER_KEY, ZOOM_SPEED_KEY,
} from "./keys";

function deleteDatabase(name: string) {
  return new Promise<void>((resolve, reject) => {
    const request = indexedDB.deleteDatabase(name);
    function fail() {
      clearTimeout(timer);
      reject(new Error(`A ${PRODUCT_NAME} tab is using this storage.`));
    }
    // A delete queued behind an older blocked request may not emit its own blocked event.
    const timer = setTimeout(fail, 2_500);
    request.onsuccess = () => { clearTimeout(timer); resolve(); };
    request.onerror = fail;
    request.onblocked = fail;
  });
}

async function romFolder() {
  const root = await navigator.storage?.getDirectory?.().catch(() => null);
  if (root) {
    try {
      await root.getDirectoryHandle(ROM_DIRECTORY);
      localStorage.setItem(OPFS_ROM_HINT, "1");
      return root;
    } catch (error) {
      if (hasErrorName(error, "NotFoundError")) return null;
      throw error;
    }
  }
  // Some WebKit profiles expose OPFS but reject getDirectory(). Read older library
  // pointers too, so inaccessible personal files never get reported as erased.
  const hasFiles = localStorage.getItem(OPFS_ROM_HINT) || await createBrowserBackend().transaction(
    ["games", "opfsGarbage"], "readonly", async (tx) =>
      (await tx.all("games")).some(({ location }) => location === "opfs") || (await tx.all("opfsGarbage")).length > 0,
  );
  if (hasFiles) throw new Error("Game files are inaccessible.");
  return null;
}

async function deleteLibrary(): Promise<string[]> {
  let root: FileSystemDirectoryHandle | null;
  try {
    root = await romFolder();
    await deleteDatabase(DATABASE_NAME);
  } catch {
    // A blocking connection may still use its ROMs. Keep those files until the records are gone.
    return ["games and saves", "game files"];
  }
  try {
    if (root) {
      await root.removeEntry(ROM_DIRECTORY, { recursive: true }).catch((error: unknown) => {
        if (!hasErrorName(error, "NotFoundError")) throw error;
      });
    }
    localStorage.removeItem(OPFS_ROM_HINT);
    return [];
  } catch {
    return ["game files"];
  }
}

function clearSettings() {
  for (const key of [useStore.persist.getOptions().name, "dualscreen:controls", GRAPHICS_KEY, ZOOM_SPEED_KEY, ROOM_PREFERENCE_KEY, HARDWARE_FEEDBACK_KEY, HOME_SCREEN_HINT_KEY, RELAY_DEVICE_KEY, FLIPBOOK_SESSION_KEY, STUDIO_VOTER_KEY, "pc:slot"]) {
    if (key) localStorage.removeItem(key);
  }
  const localKeys = Array.from({ length: localStorage.length }, (_, index) => localStorage.key(index));
  for (const key of localKeys) if (key?.startsWith(PRIVATE_SAFETY_PREFIX)) localStorage.removeItem(key);
  const privateKeys = Array.from({ length: sessionStorage.length }, (_, index) => sessionStorage.key(index))
    .filter((key): key is string => !!key && (key.startsWith("pc:resume:") || key.startsWith("pc:mute:")));
  privateKeys.forEach((key) => sessionStorage.removeItem(key));
}

/** Repeatable in a reset-only document holding the device lock. */
export async function eraseDeviceData() {
  const steps = [
    { label: "profile and settings", clear: async () => clearSettings() },
    { label: "saved consoles", clear: () => deleteDatabase("dualscreen-console-configurations") },
    { label: "scrapbook drawings", clear: () => deleteDatabase("dualscreen-scrapbook") },
    { label: "saved console previews", clear: () => deleteDatabase("dualscreen-console-poster") },
  ];
  const [results, library] = await Promise.all([
    Promise.allSettled(steps.map(({ clear }) => clear())),
    deleteLibrary(),
  ]);
  return [...steps.filter((_, index) => results[index].status === "rejected").map(({ label }) => label), ...library];
}
