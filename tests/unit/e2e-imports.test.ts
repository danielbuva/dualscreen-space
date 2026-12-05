import { readdirSync, readFileSync } from "node:fs";
import { expect, it } from "vitest";

// tests/e2e/test.ts mutes browser audio; a spec importing Playwright directly would bypass it.
it("browser tests import test helpers from tests/e2e/test.ts, not @playwright/test", () => {
  const dir = new URL("../e2e/", import.meta.url);
  const direct = readdirSync(dir).filter((file) => file.endsWith(".ts") && file !== "test.ts")
    .filter((file) => readFileSync(new URL(file, dir), "utf8").includes('"@playwright/test"'));
  expect(direct).toEqual([]);
});
