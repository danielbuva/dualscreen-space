import { describe, expect, it } from "vitest";
import { seatedGameId, whenGameIdle } from "../../../client/src/library/seated";
import type { CartridgeRecord } from "../../../client/src/library/types";

const card = (id: string, gameId: string) => ({ id, gameId }) as CartridgeRecord;

describe("seated game", () => {
  it("maps the seated cartridge record to its ROM checksum, the key saves use", () => {
    const cartridges = [card("uuid-a", "sha-a"), card("uuid-b", "sha-b")];
    expect(seatedGameId({ cartridges, insertedId: "uuid-b" })).toBe("sha-b");
    expect(seatedGameId({ cartridges, insertedId: null })).toBeNull();
    expect(seatedGameId({ cartridges, insertedId: "missing" })).toBeNull();
  });
});

describe("save import while a game shuts down", () => {
  it("waits for the final save before importing, then rechecks the slot", async () => {
    const order: string[] = [];
    let finish!: () => void;
    const shutdown = new Promise<void>((resolve) => (finish = resolve)).then(() => order.push("final save"));
    const importing = whenGameIdle("sha-a", () => null, () => shutdown, async () => { order.push("import"); return 1; });
    await Promise.resolve();
    expect(order).toEqual([]);
    finish();
    await expect(importing).resolves.toEqual({ ok: true, value: 1 });
    expect(order).toEqual(["final save", "import"]);
  });

  it("refuses when the game is seated again while its shutdown finishes", async () => {
    let seated: string | null = null;
    const shutdown = Promise.resolve().then(() => { seated = "sha-a"; });
    let ran = false;
    await expect(whenGameIdle("sha-a", () => seated, () => shutdown, async () => { ran = true; })).resolves.toEqual({ ok: false });
    expect(ran).toBe(false);
  });

  it("refuses a seated game and imports an idle one even if its shutdown failed", async () => {
    await expect(whenGameIdle("sha-a", () => "sha-a", () => undefined, async () => 1)).resolves.toEqual({ ok: false });
    await expect(whenGameIdle("sha-a", () => null, () => Promise.reject(new Error("x")), async () => 2)).resolves.toEqual({ ok: true, value: 2 });
  });
});
