import type { DirectSource } from "../../library/homebrew";

/** Read exactly the catalogued size. The library verifies SHA-256 before storing the blob. */
export async function downloadGame(source: DirectSource, signal: AbortSignal, progress: (bytes: number) => void) {
  const response = await fetch(source.url, {
    signal,
    mode: "cors",
    credentials: "omit",
    referrerPolicy: "no-referrer",
    redirect: "error",
    cache: "no-store",
  });
  if (!response.ok || !response.body) {
    void response.body?.cancel().catch(() => {});
    throw new Error("Game download unavailable");
  }
  const reader = response.body.getReader();
  try {
    const bytes = new Uint8Array(source.size);
    let received = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (signal.aborted) throw signal.reason;
      if (done) break;
      if (value.byteLength > bytes.length - received) return null;
      bytes.set(value, received);
      received += value.byteLength;
      progress(received);
    }
    return received === bytes.length ? new Blob([bytes]) : null;
  } finally {
    void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
