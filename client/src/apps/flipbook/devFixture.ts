/**
 * DEV ONLY. Imported behind `import.meta.env.DEV` in FlipbookApp.ts, so neither
 * this module nor the test fixtures it pulls in reach a production build.
 *
 * The shipped app browses RexiMemo through the site's relay. In development,
 * `?flipbook=fixture` plugs in the in-memory test provider instead, so the
 * screens, the player and the sign-in flow can be worked on without the API:
 * original generated animations, made-up creators, no network.
 * `?flipbook=fixture-auth` requires sign-in first; the code is FX-TEST-0001.
 */
import { createFixtureSource } from "../../../../tests/fixtures/flipbook/source";

export function fixtureSource(mode: string) {
  return createFixtureSource({ requireAuth: mode === "fixture-auth", delayMs: 250 });
}
