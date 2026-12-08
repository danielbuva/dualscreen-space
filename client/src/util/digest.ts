/**
 * SHA-256 as lowercase hex for the startup bundle. Secure contexts use
 * `crypto.subtle`; only pages opened over plain HTTP (where no service worker
 * or offline cache exists either) load the pure-JS digest from ./sha256.
 */
export async function sha256Hex(data: BufferSource): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) return (await import("./sha256")).sha256Hex(data);
  return Array.from(new Uint8Array(await subtle.digest("SHA-256", data)), (byte) => byte.toString(16).padStart(2, "0")).join("");
}
