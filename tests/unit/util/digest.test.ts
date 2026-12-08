import { createHash } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { sha256Hex } from "../../../client/src/util/digest";

const expected = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

describe("startup SHA-256", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("uses the platform digest in a secure context", async () => {
    const bytes = new TextEncoder().encode("dualscreen");
    expect(await sha256Hex(bytes)).toBe(expected(bytes));
  });

  it("loads the pure-JS digest without crypto.subtle and gives the same hash", async () => {
    vi.stubGlobal("crypto", {});
    const bytes = new Uint8Array(1000).map((_, i) => i * 7);
    expect(await sha256Hex(bytes)).toBe(expected(bytes));
  });
});
