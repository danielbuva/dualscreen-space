const HEADER_SIZE = 0x160;
/** Header (0x200) plus code; homebrew can be far smaller than retail cards. */
export const MIN_ROM_SIZE = 16 * 1024;
export const MAX_ROM_SIZE = 512 * 1024 * 1024;

type HeaderResult =
  | { ok: true; title: string; gameCode: string }
  | { ok: false; reason: "not_nds" | "too_large" | "corrupt"; message: string };

function headerCrc(bytes: Uint8Array): number {
  let crc = 0xffff;
  for (const byte of bytes.subarray(0, 0x15e)) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xa001 : 0);
    }
  }
  return crc;
}

function printableAscii(bytes: Uint8Array): boolean {
  return bytes.every((byte) => byte >= 0x20 && byte <= 0x7e);
}

export async function readNdsHeader(file: Blob): Promise<HeaderResult> {
  if (file.size > MAX_ROM_SIZE) {
    return { ok: false, reason: "too_large", message: ".nds game files must be 512 MiB or smaller." };
  }
  if (file.size < MIN_ROM_SIZE) {
    return { ok: false, reason: "not_nds", message: "This file is too small to be an .nds game file." };
  }

  const header = new DataView(await file.slice(0, HEADER_SIZE).arrayBuffer());
  const bytes = new Uint8Array(header.buffer);
  const titleField = bytes.subarray(0, 12);
  const titleEnd = titleField.indexOf(0);
  const title = titleEnd < 0 ? titleField : titleField.subarray(0, titleEnd);
  const titlePadding = titleEnd < 0 ? [] : titleField.subarray(titleEnd);
  const gameCode = bytes.subarray(0x0c, 0x10);
  const unitCode = header.getUint8(0x12);
  // Some early homebrew uses a PassMe loader branch in place of the title.
  const passMe = header.getUint32(0, true) === 0xea00002e && bytes.subarray(4, 12).every((byte) => byte === 0) &&
    header.getUint32(0x0c, true) === 0x23232323 && header.getUint32(0xac, false) === 0x50415353;
  const validTitle = passMe || (printableAscii(title) && titlePadding.every((byte) => byte === 0 || byte === 0x20));
  if (![0, 2, 3].includes(unitCode) || !validTitle || !printableAscii(gameCode)) {
    return { ok: false, reason: "not_nds", message: "This file does not have a recognizable .nds header." };
  }
  if (header.getUint16(0x15e, true) !== headerCrc(bytes)) {
    return { ok: false, reason: "corrupt", message: "The .nds header checksum does not match." };
  }

  const u32 = (offset: number) => header.getUint32(offset, true);
  const inRom = (offset: number, length: number) => offset >= 0x200 && offset + length <= file.size;
  const arm9 = { offset: u32(0x20), size: u32(0x2c) };
  const arm7 = { offset: u32(0x30), size: u32(0x3c) };
  const validArm = ({ offset, size }: typeof arm9) => size > 0 && offset % 4 === 0 && inRom(offset, size);
  const disjoint = arm9.offset + arm9.size <= arm7.offset || arm7.offset + arm7.size <= arm9.offset;
  // File name table, file allocation table, and ARM9/ARM7 overlay tables are optional.
  const validTables = [0x40, 0x48, 0x50, 0x58].every((field) => {
    const offset = u32(field);
    const length = u32(field + 4);
    return (offset === 0 && length === 0) || inRom(offset, length);
  });
  const banner = u32(0x68);
  if (!validArm(arm9) || !validArm(arm7) || !disjoint || !validTables ||
      (banner !== 0 && !inRom(banner, 0x840))) {
    return { ok: false, reason: "corrupt", message: "The .nds header points to invalid game data." };
  }
  return { ok: true, title: passMe ? "" : String.fromCharCode(...title).trim(), gameCode: String.fromCharCode(...gameCode) };
}
