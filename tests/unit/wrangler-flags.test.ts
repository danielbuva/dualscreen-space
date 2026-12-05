import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

// The feedback relay calls fetch with redirect: "error", which throws in Workers without this flag.
it("enables fetch_redirect_error in every Worker environment that sets compatibility flags", () => {
  const config = readFileSync(new URL("../../wrangler.toml", import.meta.url), "utf8");
  const lines = config.split("\n").filter((line) => line.startsWith("compatibility_flags"));
  expect(lines.length).toBeGreaterThan(0);
  for (const line of lines) expect(line).toContain('"fetch_redirect_error"');
  expect(readFileSync(new URL("../../shared/relay/feedback.ts", import.meta.url), "utf8")).toContain('redirect: "error"');
});
