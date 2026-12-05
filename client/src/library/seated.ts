import type { CartridgeRecord } from "./types";

/** The ROM checksum (save key) of the seated cartridge; insertedId is the cartridge's own record ID. */
export function seatedGameId({ cartridges, insertedId }: { cartridges: readonly CartridgeRecord[]; insertedId: string | null }) {
  return insertedId ? cartridges.find((c) => c.id === insertedId)?.gameId ?? null : null;
}

/**
 * Runs a save import only while the game is neither seated nor still writing its final save:
 * a running game, or one whose shutdown is pending, would write its in-memory save over the import.
 */
export async function whenGameIdle<T>(
  gameId: string, seated: () => string | null, shutdown: () => Promise<unknown> | undefined, run: () => Promise<T>,
): Promise<{ ok: true; value: T } | { ok: false }> {
  if (seated() === gameId) return { ok: false };
  await shutdown()?.catch(() => {});
  if (seated() === gameId) return { ok: false };
  return { ok: true, value: await run() };
}
