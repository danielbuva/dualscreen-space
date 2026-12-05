import { readAdvanceHeader } from "./gba";
import { readNdsHeader } from "./nds";

export async function readCartridgeHeader(file: Blob & { name?: string }) {
  if (file.name?.toLowerCase().endsWith(".gba")) {
    const header = await readAdvanceHeader(file);
    return header.ok ? { ...header, platform: "gba" as const } : header;
  }
  const header = await readNdsHeader(file);
  if (header.ok) return { ...header, platform: "nds" as const };
  const advance = await readAdvanceHeader(file);
  if (advance.ok) return { ...advance, platform: "gba" as const };
  return advance.reason === "corrupt" && header.reason === "not_nds" ? advance : header;
}
