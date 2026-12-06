# Flipbook

Flipbook is a native console app for flip-book animations. Open **Flipbook** from the home menu on any model: it sits beside **Shop** on the DualScreen and Lite menus, and after **Shop** in the Camera carousel.

## What ships today

- **A "not here yet" post.** Flipbook opens on a notice pinned to its own notice board. The notice says watching community flipbooks is coming, and that we're asking RexiMemo for permission first. The top screen shows a small original doodle of a curtain being hung on an empty stage. It contains no animations and no community content. The touch screen offers **Studio**, **Watch now on RexiMemo** (opens RexiMemo's own site in a new tab) and **Back**.
- **Studio interest count.** A real, persistent count of browsers that would like to draw flipbooks in the console, with withdrawal (see *Studio count*).
- **The community client, ready for a provider.** Browsing (New, Popular, Hot, Channels), playback, creator profiles, comments, search, sign-in, stars, favourites and follows are built and tested. They open only when a community provider is configured, and none ships yet.

**Controls:** the d-pad moves focus, **A** selects, **B** goes back and leaves from the post. **L/R** turn pages (or step frames while paused), **START** plays and pauses, **X** shows details, and **Y** erases while typing. The **Flipbook controls** disclosure mirrors every screen as named browser controls, with a status line and, when a screen takes text, a text field.

RexiMemo calls its posts *flipnotes*. Inside the console they are called flipbooks, and the code keeps that word only for provider data.

## Pending: RexiMemo

The community side depends on [RexiMemo](https://reximemo.net/) ([API docs](https://reximemo.net/api/docs)), which is not connected.

- Every v1 endpoint, reads included, needs a bearer key (`rxm_…`).
- Responses carry no CORS headers, and preflights return `501`, so a browser can't call the API directly.
- The owner is contacting RexiMemo directly for written permission to reach the API through a **server-side proxy**: a DualScreen Space Worker route using a shared read-only key, so people can browse without signing in.

Until permission arrives in writing, the shipped app makes **no requests to RexiMemo**. There is no proxy route, no key, and no RexiMemo origin in the connection policy. The only link is an ordinary new-tab link to RexiMemo's site.

### Proxy plan, once permission is granted

1. **Worker route** `GET /api/community/v1/*` in `worker/src/`, following the Studio route's patterns (`worker/src/index.ts`).
   - Allow-list only the read endpoints Flipbook uses: `/flipnotes`, `/flipnotes/{id}`, `/file.ppm`, `/thumbnail.png`, `/comments`, `/users/{id}…`, `/channels…`, `/search`.
   - Add the shared key from a Worker secret the owner sets in Cloudflare.
   - Check the site's `Origin` and apply the per-address rate limit.
   - Pass RexiMemo's `Retry-After` through.
   - Store and cache nothing, and log no paths or queries. This keeps the "never host or relay third-party files" rule. The proxy relays only because RexiMemo has given permission in writing, and the permission's terms (caching, rate, attribution) become the route's limits.
2. **Signed-in actions** (stars, favourites, comments, follows) depend on what RexiMemo permits.
   - *Proxied with the user's own key:* the login-code exchange (`POST /auth/login-code`) also goes through the Worker. The user's key stays in their browser and is forwarded per request, never stored server-side.
   - *Direct from the browser:* if RexiMemo instead enables CORS for this origin, the client calls RexiMemo directly for those actions, and RexiMemo's origin goes in `connect-src` (in `server/src/securityHeaders.ts`) with a test like the Healz one.
3. **A provider** `client/src/apps/flipbook/api/reximemo.ts` implementing `FlipbookSource` against the proxy.
   - Map responses into Flipbook's types and failures into `FlipbookError` kinds.
   - Send no credentials or referrer, limit concurrency, and back off on `429`.
   - Play `file.ppm` without `download=1`, so watching isn't counted as a download.
   - A provider built against the direct API was written and tested before this change. It is in this PR's history at commit `faff740` (`api/reximemo.ts`, `api/session.ts`) and can be adapted. Review found two fixes it needs first:
     - Recheck the `429` back-off after a queued request gets its slot, and release the slot if it is refused.
     - After a successful code exchange, rethrow cancellation of the follow-up `/me` request, so an abandoned sign-in can't navigate.
4. **Wire it in** in `openFlipbook` at the end of `FlipbookApp.ts`: `new FlipbookApp(model, { source: new RexiMemoSource() })`. With a source, Flipbook opens on browsing instead of the post. Nothing else in the screens changes.
5. **Device data.** If a user key is stored, add its `localStorage` key to `client/src/device/keys.ts` and `clearSettings` in `client/src/device/erase.ts`, and describe it in the privacy page's Flipbook section.
6. **Docs and tests.**
   - Update the privacy page (what RexiMemo and the proxy receive), the licences page (community content belongs to its creators under [RexiMemo's terms](https://reximemo.net/terms)) and this file.
   - Add Worker tests for the allow-list, the secret, the origin check and rate limits.
   - Update `tests/e2e/flipbook.spec.ts`: the coming-soon assertions become browsing assertions, with the proxy answered by a local fixture.

### Known API limits

- Response schemas are undocumented, so a provider must read fields defensively.
- `yellow` is the only documented star colour.
- No comment length limit is documented. The client caps comments at 200 characters.

## Architecture

```
client/src/apps/flipbook/
  route.ts           one-line menu registration (with icon.ts, all Flipbook has in the startup bundle)
  icon.ts            original menu icon
  FlipbookApp.ts     App + page stack, transitions, focus, input, controls mirror, teardown
  api/types.ts       domain types, the FlipbookSource provider interface, failure kinds
  api/community.ts   the pending community's name and site link (never fetched)
  collection.ts      paged grids and lists, failure copy
  player.ts          flipnote.js decoder + Web Audio playback (lazy)
  images.ts          bounded in-memory thumbnail cache
  pages/comingSoon.ts  the "not here yet" post (front page without a provider)
  pages/studio.ts      Studio interest count
  pages/*.ts           home, flipnote, creator, channel, comments, search, text entry, account
  studioInterest.ts    client for /api/studio-interest
  devFixture.ts        development-only test provider hook
worker/src/StudioInterest.ts   Durable Object behind the Studio count
shared/src/studioInterest.ts   request and response contract for the count
```

**Provider interface.** Screens depend only on `FlipbookSource` in `api/types.ts`. It covers browse, search, flipbook detail, file and thumbnail, comments, creator, creator shelves, avatars, channels, sign-in (with the provider's own code format and hint), the account, favourites, stars, comments and follows. It also carries a `Capabilities` record so screens hide actions a provider doesn't offer. Failures are `FlipbookError`s of kind `offline`, `unreachable`, `signin`, `expired`, `forbidden`, `missing`, `rate`, `invalid` or `server`. Each screen shows its own copy for each kind and offers recovery (sign in, try again, open the provider).

**The app.** `FlipbookApp` owns the page stack and its transitions: the top screen lifts like a top-bound pad and the touch screen slides, with reduced motion respected. It also owns d-pad focus, touch, sounds, repaint only of changed screens, and the accessible mirror. On exit it aborts everything through one `AbortSignal`, leaves every page, closes cached thumbnails and stops audio.

**Studio count.** `GET`/`POST /api/studio-interest` is backed by one SQLite Durable Object.
- The browser makes a random 128-bit token only when you say yes and sends it in a header. The object stores only its SHA-256 digest and the day it was counted.
- Each browser counts once and can withdraw.
- New votes are limited to six per network per day, keyed by a digest with a daily random salt. A Durable Object alarm at the next UTC midnight deletes that salt, the day's network buckets and each vote's link to its bucket, whether or not another request arrives. Taking a vote back the same day frees its slot in the network bucket it was counted in. Overlapping votes from one browser count once.
- Writes need the site's own `Origin`, JSON bodies of at most 64 bytes, and pass the Worker's per-address rate limit.
- The number shown is always the stored count.

## Performance

- Nothing loads until the icon is opened. In the startup bundle Flipbook is only its menu icon and slots, a one-line route on the shared lazy-route shim (`os/lazyRoute.ts`, also used by Shop), and the Studio key that device erase clears: about 400 B compressed.
- `FlipbookApp` (18.3 KB Brotli) loads on open.
- The flipnote.js decoder (5.7 KB Brotli) is a separate lazy chunk. It loads only when an animation plays, which needs a provider, so it never loads in today's build.
- Both chunks have written budgets in `docs/benchmarks/download-baseline.json`.
- Opening Flipbook sends only the Studio count request, and only when Studio is opened.

## Licensing and privacy

- flipnote.js 6.3.1 is MIT, compatible with GPL-3.0-or-later ([notice](../client/public/licenses/flipnote.js.txt)).
- Flipbook's icon, illustrations, layout and sounds are original.
- No third-party animations ship, and no test fixture ships.
- The Studio token (`dualscreen:studio-interest`) is created only when you vote, and device erase clears it. If storage is full or disabled, the token is kept in memory for the rest of the visit, so taking the vote back still works.
- Flipbook sends nothing to analytics.
- The [privacy page](../client/public/legal/privacy.html#flipbook) covers the link-out and the Studio count.

## Testing

- `tests/unit/apps/flipbook.test.ts` covers:
  - the app with no provider: the coming-soon post, the link-out allow-list, Studio, exit, and no community requests;
  - the full community flow through the real screens with the in-memory test provider: browse, tabs, play, the sign-in wall and login code, star, favourite, comment, follow, search once for three tabs, and rate-limit and sign-in copy;
  - generated animations decoding in flipnote.js.
- `tests/worker/studio-interest.test.ts` covers counting once, withdrawal, the per-network cap and its same-day refund, the midnight alarm's cleanup, and rejected cross-site or malformed writes.
- `tests/e2e/flipbook.spec.ts` runs against the production build:
  - launch from the Lite menu and the Camera carousel, the post, the link-out, and a persistent Studio vote and withdrawal across relaunch and reload;
  - B navigation, controls teardown, no requests to any other host, and the decoder never loading.

`tests/fixtures/flipbook/` holds the in-memory provider (`source.ts`: five made-up creators, two channels) and a small `.ppm` encoder (`ppm.ts`) that generates 30 original animations. None of it ships. To work on the community screens, run `npm run dev -w client`, then open `/?flipbook=fixture`, or `/?flipbook=fixture-auth` to require sign-in (the code is `FX-TEST-0001`). That path is behind `import.meta.env.DEV` and is absent from production builds.
