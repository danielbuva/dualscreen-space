export const MIN_ADVANCE_ROM_SIZE = 0xc4;
const MAX_ADVANCE_ROM_SIZE = 32 * 1024 * 1024;

type HeaderResult =
  | { ok: true; title: string; gameCode: string }
  | { ok: false; reason: "not_gba" | "too_large" | "corrupt"; message: string };

export async function readAdvanceHeader(file: Blob): Promise<HeaderResult> {
  if (file.size > MAX_ADVANCE_ROM_SIZE) {
    return { ok: false, reason: "too_large", message: "Advance cartridge files must be 32 MiB or smaller." };
  }
  const invalid = { ok: false, reason: "not_gba", message: "This file does not have a recognizable Advance cartridge header." } as const;
  if (file.size < MIN_ADVANCE_ROM_SIZE) return invalid;

  const header = new Uint8Array(await file.slice(0, 0xc0).arrayBuffer());
  if (header[0xb2] !== 0x96 || !header.subarray(0xb5, 0xbc).every((byte) => byte === 0)) return invalid;

  // The complement byte makes the sum from the title through version equal to -0x19 mod 256.
  const sum = header.subarray(0xa0, 0xbe).reduce((total, byte) => total + byte, 0);
  if (((sum + 0x19) & 0xff) !== 0) {
    return { ok: false, reason: "corrupt", message: "The Advance cartridge header checksum does not match." };
  }
  const ascii = (byte: number) => byte >= 0x20 && byte <= 0x7e ? byte : 0x20;
  const titleField = header.subarray(0xa0, 0xac);
  const end = titleField.indexOf(0);
  const title = String.fromCharCode(...titleField.subarray(0, end < 0 ? titleField.length : end).map(ascii)).trim();
  const gameCode = String.fromCharCode(...header.subarray(0xac, 0xb0).map(ascii));
  return { ok: true, title, gameCode };
}
