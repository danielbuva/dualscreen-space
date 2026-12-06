/**
 * DEV ONLY. Imported behind `import.meta.env.DEV` in route.ts, so neither this
 * module nor the test fixtures it pulls in reach a production build.
 *
 * Opening the console with `?flipbook=fixture` points Flipbook's real RexiMemo
 * adapter at the local test fixture instead of the network. The adapter, its
 * parsing and every screen run unchanged; only `fetch` is swapped.
 * `?flipbook=fixture-auth` makes every read require sign-in (as the live API
 * does today); the fixture's login code is RM-TEST-CODE-0001.
 */
import { createReximemoFixture } from "../../../../tests/fixtures/flipbook/reximemo";
import { RexiMemoSource } from "./api/reximemo";

export function fixtureSource(mode: string) {
  const fixture = createReximemoFixture({ requireAuth: mode === "fixture-auth", delayMs: 250 });
  return new RexiMemoSource({
    fetch: async (input, init = {}) => {
      const headers: Record<string, string> = {};
      new Headers(init.headers).forEach((value, key) => { headers[key] = value; });
      if (init.signal?.aborted) throw new DOMException("Aborted", "AbortError");
      const response = await fixture.handle({ method: init.method ?? "GET", url: String(input), headers, body: init.body as string | undefined });
      if (init.signal?.aborted) throw new DOMException("Aborted", "AbortError");
      return new Response(response.body as BodyInit, { status: response.status, headers: response.headers });
    },
  });
}
