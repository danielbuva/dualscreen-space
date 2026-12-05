import { DEFAULT_SHELL } from "./palettes";
import { useRoom } from "../environments/preference";
import { posterLayout } from "./posterLayout";
import { hasSavedProfileAtStartup, type Hardware } from "../store/profile";
import type { Orientation } from "../orientation";
import type { ThemeMode } from "../ui/theme";

declare const __GEOMETRY_SOURCE__: string;

const STORE = "poster";
const LAST = "last-dark-frame";

export function startupPosterSpec(hardware: Hardware, orientation: Orientation, theme: ThemeMode, lidOpen: boolean) {
  const { model, shell, buttons, stylus, charms, strap, stickers } = hardware;
  const width = innerWidth;
  const height = innerHeight;
  const { insets, stock } = posterLayout(model);
  const dpr = Math.max(1, Math.min(2, devicePixelRatio));
  const evenLighting = useRoom.getState().evenLighting;
  // Builder revisions include part placement even when the baked mesh buffers stay identical.
  const key = JSON.stringify([__GEOMETRY_SOURCE__, model, shell, buttons, stylus, charms, strap, stickers, orientation, theme, lidOpen,
    width, height, dpr, insets.top, insets.bottom, insets.side,
    ...(evenLighting ? [evenLighting] : []),
    ...(stickers.length ? [hardware.stickerPlacement] : [])]);
  // The stock assets show this exact play framing and contain no personal accessories.
  const plain = hasSavedProfileAtStartup && !evenLighting && shell === DEFAULT_SHELL[model] && buttons === "default" && stylus === "default" &&
    !charms.length && !strap && !stickers.length && orientation === "normal" && theme === "light" && lidOpen;
  return { key, width, height, dpr, stock: plain && stock ? `${import.meta.env.BASE_URL}console-posters/${model}-${stock.width}x${stock.height}${stock.suffix}.webp` : undefined };
}

function openPosterDb() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("dualscreen-console-poster", 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

type PosterFormat = "image/webp" | "image/jpeg";
interface StoredPoster {
  key: string;
  bytes: ArrayBuffer;
  /** Entries saved before the JPEG fallback always contain WebP. */
  type?: PosterFormat;
}

const MAX_BYTES = 512 * 1024;

/** Only the last eligible frame is kept, so storage is bounded across layout changes. */
async function readLastPoster(): Promise<StoredPoster | null | undefined> {
  let db: IDBDatabase | undefined;
  try {
    db = await openPosterDb();
    const entry = await new Promise<StoredPoster | undefined>((resolve, reject) => {
      const read = db!.transaction(STORE, "readonly").objectStore(STORE).get(LAST);
      read.onsuccess = () => resolve(read.result);
      read.onerror = () => reject(read.error);
    });
    return entry && typeof entry.key === "string" && entry.bytes instanceof ArrayBuffer ? entry : null;
  } catch {
    // Storage may be disabled by the browser.
  } finally {
    db?.close();
  }
}

let startupRead: ReturnType<typeof readLastPoster> | undefined;
/** Start the returning frame lookup alongside the app, before layout and library hydration. */
export function preloadStartupPoster() {
  startupRead ??= readLastPoster();
}

export function releaseStartupPoster() {
  startupRead = undefined;
}

export async function readStartupPoster(key: string): Promise<{ key: string | null; blob?: Blob } | undefined> {
  // The stored entry remains the same while the starting console is resized.
  // Reuse that read so a matching layout can bring the image back immediately.
  const read = startupRead ??= readLastPoster();
  const entry = await read;
  if (entry === undefined) {
    if (startupRead === read) releaseStartupPoster();
    return;
  }
  return {
    key: entry?.key ?? null,
    blob: entry?.key === key ? new Blob([entry.bytes], { type: entry.type ?? "image/webp" }) : undefined,
  };
}

let nativeFormat: PosterFormat | undefined;
function posterFormat() {
  if (!nativeFormat) {
    const probe = document.createElement("canvas");
    probe.width = probe.height = 1;
    // Unsupported canvas formats silently produce PNG. Test with one pixel,
    // so browsers without WebP only encode the full WebGL frame once.
    nativeFormat = probe.toDataURL("image/webp").startsWith("data:image/webp;") ? "image/webp" : "image/jpeg";
  }
  return nativeFormat;
}

export function saveStartupPoster(canvas: HTMLCanvasElement, key: string) {
  function store(entry: StoredPoster) {
    void openPosterDb().then((db) => {
      try {
        const tx = db.transaction(STORE, "readwrite");
        tx.oncomplete = tx.onabort = () => db.close();
        tx.objectStore(STORE).put(entry, LAST);
      } catch {
        db.close();
      }
    }).catch(() => {});
  }
  // The drawing buffer is readable here, immediately after the visible render.
  try {
    const type = posterFormat();
    canvas.toBlob((blob) => {
      if (blob?.type !== type || blob.size > MAX_BYTES) return;
      void blob.arrayBuffer().then((bytes) => store({ key, bytes, type }), () => {});
    }, type, 0.9);
  } catch {
    // Capture is optional, including after a lost WebGL context.
  }
}
