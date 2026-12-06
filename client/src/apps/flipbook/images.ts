import { isAbort } from "./api/types";

type Loader = (signal: AbortSignal) => Promise<Blob | null>;

interface Entry {
  state: "loading" | "ready" | "missing";
  bitmap?: ImageBitmap;
  controller?: AbortController;
  /** When the image finished loading, for the reveal wipe. */
  readyAt: number;
}

/**
 * Decoded thumbnails and avatars for the screens on display. Memory only:
 * nothing is written to disk or Cache Storage. Least recently used images are
 * closed past `limit`, and `clear` releases everything when the app exits.
 */
export class ImageShelf {
  #entries = new Map<string, Entry>();
  #changed: () => void;

  constructor(changed: () => void, private limit = 48) {
    this.#changed = changed;
  }

  /** Returns the image when ready, starting a load the first time it is asked for. */
  get(key: string, load: Loader, now: number): Entry {
    const existing = this.#entries.get(key);
    if (existing) {
      this.#entries.delete(key);
      this.#entries.set(key, existing);
      return existing;
    }
    const controller = new AbortController();
    const entry: Entry = { state: "loading", controller, readyAt: now };
    this.#entries.set(key, entry);
    this.#trim();
    void load(controller.signal).then(async (blob) => {
      if (!blob) throw new Error("missing");
      const bitmap = await createImageBitmap(blob);
      if (controller.signal.aborted || this.#entries.get(key) !== entry) {
        bitmap.close();
        return;
      }
      entry.bitmap = bitmap;
      entry.state = "ready";
      entry.readyAt = performance.now();
      entry.controller = undefined;
      this.#changed();
    }).catch((error: unknown) => {
      if (this.#entries.get(key) !== entry) return;
      // An abandoned load is forgotten so the next view retries it.
      if (isAbort(error) || controller.signal.aborted) {
        this.#entries.delete(key);
        return;
      }
      entry.state = "missing";
      entry.controller = undefined;
      this.#changed();
    });
    return entry;
  }

  /** Stop loads nobody is looking at any more. Finished images stay for going back. */
  cancelPending(keep: ReadonlySet<string> = new Set()) {
    for (const [key, entry] of this.#entries) {
      if (entry.state === "loading" && !keep.has(key)) {
        entry.controller?.abort();
        this.#entries.delete(key);
      }
    }
  }

  #trim() {
    for (const [key, entry] of this.#entries) {
      if (this.#entries.size <= this.limit) break;
      if (entry.state === "loading") continue;
      entry.bitmap?.close();
      this.#entries.delete(key);
    }
  }

  clear() {
    for (const entry of this.#entries.values()) {
      entry.controller?.abort();
      entry.bitmap?.close();
    }
    this.#entries.clear();
  }

  get size() {
    return this.#entries.size;
  }
}

/**
 * Draw `image` into `r`, keeping its aspect ratio. Whole-number scales stay
 * pixel-crisp; anything else is smoothed so downscaled previews stay legible.
 */
export function drawFit(c: CanvasRenderingContext2D, image: CanvasImageSource & { width: number; height: number }, x: number, y: number, w: number, h: number) {
  const scale = Math.min(w / image.width, h / image.height);
  const dw = Math.round(image.width * scale);
  const dh = Math.round(image.height * scale);
  const smooth = c.imageSmoothingEnabled;
  c.imageSmoothingEnabled = !Number.isInteger(scale);
  c.drawImage(image, x + Math.floor((w - dw) / 2), y + Math.floor((h - dh) / 2), dw, dh);
  c.imageSmoothingEnabled = smooth;
}
