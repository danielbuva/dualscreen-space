import { readAdvanceHeader } from "./gba";
import { readNdsHeader } from "./nds";
import type { CartridgePlatform } from "./types";

export async function readCartridgeHeader(file: Blob & { name?: string }, platform?: CartridgePlatform) {
  if (platform === "gba" || (!platform && file.name?.toLowerCase().endsWith(".gba"))) {
    const header = await readAdvanceHeader(file);
    return header.ok ? { ...header, platform: "gba" as const } : header;
  }
  const header = await readNdsHeader(file);
  if (header.ok) return { ...header, platform: "nds" as const };
  if (platform === "nds") return header;
  const advance = await readAdvanceHeader(file);
  if (advance.ok) return { ...advance, platform: "gba" as const };
  return advance.reason === "corrupt" && header.reason === "not_nds" ? advance : header;
}
