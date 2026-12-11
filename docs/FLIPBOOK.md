# Flipbook

Flipbook is a native console app for watching flip-book animations from [RexiMemo](https://reximemo.net/), a community site. Open **Flipbook** from the home menu on any model: it sits beside **Shop** on the DualScreen and Lite menus, and after **Shop** in the Camera carousel.

DualScreen Space is an **unofficial client**, not affiliated with RexiMemo. The app says so on its welcome card, its sign-in screen and its controls, and the privacy and licences pages say so too.

## What ships

- **A title page.** Flipbook opens on its own title page, which asks RexiMemo for nothing: the wordmark on the top screen; on the touch screen a strip with Close, today's date and time, Help and an account badge, two big doors, **Watch** and **Studio**, a link to RexiMemo's own site, and a line saying Flipbook is unofficial. Every screen below it keeps a three-slot bar along the bottom: **Back** on the left, the screen's main action in the middle and its next step on the right. Paged screens have tabs at their left and right edges.
- **Browse** New, Popular and Hot, and Channels, with a preview of the focused flipbook on the top screen.
- **Play** with flipnote.js: frame timing from the audio clock, background music and sound effects, loop, scrub, frame stepping while paused.
- **Creators** (profile, their flipbooks, their favourites, follow), **comments** (text and drawn memos), and **search** across flipbooks, creators and channels.
- **Attribution.** Every flipbook shows its creator, and **Open on RexiMemo** opens its original page (`/watch/{id}`); creators link to `/user/@{username}`. Publishing, account settings and anything Flipbook doesn't do link out to RexiMemo.
- **Sign in** with a one-time RexiMemo login code to star, favourite, comment and follow.
- **Help.** Five short topics, each a couple of pages turned with **L/R** or the bar, with a small two-screen diagram that picks out the part the topic is about.
- **Studio**, a real count of people who'd like to draw flipbooks in the console, with withdrawal.

**Controls:** the d-pad moves focus, **A** selects, **B** goes back. **L/R** turn pages (or step frames while paused), **START** plays and pauses, **X** shows details, and **Y** erases while typing. The **Flipbook controls** disclosure mirrors every screen as named browser controls, with a status line and, when a screen takes text, a text field.

RexiMemo calls its posts *flipnotes*. Inside the console they are called flipbooks, and the code keeps the other word only for provider data.

## RexiMemo access

RexiMemo issued DualScreen Space a public-read API key for this use, with written terms. The parts that shape the code:

- **The key is a Worker secret,** `REXIMEMO_API_KEY`. It never reaches a browser. It allows public browsing, search, profiles, Flipnote details and comments, thumbnails, and PPM playback where the creator permits downloads. It grants no private or account data, uploads or account actions. It expires one year after issue and can be revoked.
- **Relay without retaining.** Requests go through our Worker. No Flipnote, thumbnail or PPM is kept beyond the request.
- **Identify the client** in `User-Agent`. Show creator attribution and link each Flipnote to its original page.
- **Label DualScreen Space as unofficial,** and imply no affiliation.
- **No bulk mirroring,** and no getting around visibility, download, moderation, age or rate restrictions.
- **Rates:** the key allows 120 requests a minute (and RexiMemo limits each address to 1,200). Each visitor is limited to about 30 a minute, with back-off on `429` that respects `Retry-After`.
- **Signed-in actions:** each person redeems their own one-time code at `POST /api/v1/auth/login-code`, and their personal credential is used only for their own actions, kept out of URLs and shared logs.
- **Tell RexiMemo promptly** if the key is exposed, and make reasonable changes they ask for. Contact `support@reximemo.net` for a different limit or to renew the key.

RexiMemo also enabled CORS for `https://dualscreen.space`. Flipbook doesn't need it: everything goes through the same-origin relay, so it also works on preview and local builds.

### Setting it up

1. Set `REXIMEMO_API_KEY` as a secret on each Worker that should browse: `dualscreen-space` (production) and, for testing, `dualscreen-space-preview` or `dualscreen-space-public-preview`. The owner sets it in Cloudflare; it is never committed or pasted anywhere else.
2. Deploy. The `CommunityGate` Durable Object is created by migration `v5`. Each environment has its `COMMUNITY_GATE` and `COMMUNITY_VISITOR_LIMIT` bindings in `wrangler.toml`.
3. Without the secret the relay answers `503` and Flipbook shows that RexiMemo can't be reached, with a link to the site.
4. **Renewal:** the key expires one year after issue. Ask RexiMemo for a new one before then and replace the secret. If it's ever exposed, replace it and tell RexiMemo.

For local development against the real API, put `REXIMEMO_API_KEY` in an untracked `.dev.vars` file and run the Worker with `npx wrangler dev`. Vite proxies `/api/community` to it.

## The relay

`worker/src/community.ts` serves `/api/community/v1/*` and relays to `https://reximemo.net/api/v1/*`.

- **Allow-list.** `GET` for `/flipnotes`, `/flipnotes/{id}`, its `/comments`, `/thumbnail.png` and `/file.ppm`, `/comments/{id}/thumbnail.png`, `/users/{id}`, its `/flipnotes`, `/favorites` and `/profile-picture.png`, `/channels`, `/channels/{id}` and its `/flipnotes`, `/search`, and `/me`. `POST` for `/auth/login-code`, `/flipnotes/{id}/favorite`, `/stars` and `/comments`, and `/users/{id}/follow`. Everything else is `404` or `405`. IDs must match `[A-Za-z0-9_-]{1,64}`.
- **Query parameters** are rebuilt from a per-route list (`page`, `per_page` ≤ 50, `sort`, `q` ≤ 100 characters, `limit` ≤ 50). Anything else is dropped, including `download=1`: playing a flipbook is a view, not a download.
- **Whose key.**
  - Public reads always use the shared key, even when someone is signed in.
  - A flipbook's or creator's page uses the person's own credential when they send one, so it can show their own favourite or follow.
  - `/me` and the actions require their own credential and never fall back to the shared key.
  - The login-code exchange sends no key.
- **Only our pages.** A request with an `Origin` must be the site's own, and a `Sec-Fetch-Site` other than `same-origin` is refused. `POST` bodies must be JSON objects of at most 2 KB.
- **Limits.**
  - Each visitor (by connection address) gets 30 requests a minute through the `COMMUNITY_VISITOR_LIMIT` binding.
  - Shared-key requests also pass `CommunityGate`, one Durable Object for every visitor and location. It lets through at most 110 in any rolling 60 seconds, under RexiMemo's 120.
  - When RexiMemo answers `429`, the gate pauses every shared-key request for its `Retry-After` (30 s if none), and the relay passes `Retry-After` on.
  - The gate holds only those times, in memory.
- **Nothing kept.** Responses are streamed through with `Cache-Control: no-store`. Only `Content-Type` and `Retry-After` are passed on, never cookies. Redirects and network failures become `502`. Nothing about the request is logged.
- **Sent upstream:** the method, the path, the cleaned query, the JSON body, `Accept`, the key, and `User-Agent: DualScreenSpace-Flipbook/1.0 (+https://dualscreen.space; unofficial client)`. No address, cookie or browser header is forwarded.

### Known API limits

- Response schemas are undocumented, so the adapter (`api/reximemo.ts`) reads fields defensively and accepts a few spellings. If RexiMemo's real responses differ, only that file changes.
- `yellow` is the only documented star colour.
- No comment length limit is documented. The client caps comments at 200 characters.
- The docs don't say which status a creator's download setting produces. Any `403` on a file shows that the creator doesn't allow it to be played here.

## Architecture

```
client/src/apps/flipbook/
  route.ts           one-line menu registration (with icon.ts, all Flipbook has in the startup bundle)
  icon.ts            original menu icon
  FlipbookApp.ts     App + page stack, transitions, focus, input, controls mirror, teardown
  api/types.ts       domain types, the FlipbookSource provider interface, failure kinds
  api/reximemo.ts    RexiMemoSource: the adapter, through the relay
  api/session.ts     the signed-in person's own credential, in this browser
  api/community.ts   RexiMemo's name and site
  collection.ts      paged grids and lists, failure copy
  player.ts          flipnote.js decoder + Web Audio playback (lazy)
  images.ts          bounded in-memory thumbnail cache
  pages/title.ts     the title page (front page)
  pages/help.ts      Help topics
  pages/*.ts         home, flipnote, creator, channel, comments, search, text entry, account, Studio
  studioInterest.ts  client for /api/studio-interest
  devFixture.ts      development-only test provider hook
worker/src/community.ts        the relay and CommunityGate
worker/src/StudioInterest.ts   Durable Object behind the Studio count
shared/src/community.ts        relay path, key format, User-Agent
shared/src/studioInterest.ts   request and response contract for the count
```

**Provider interface.** Screens depend only on `FlipbookSource` in `api/types.ts`. It covers:
- reading: browse, search, flipbook detail, file and thumbnail, comments, creator, creator shelves, avatars and channels;
- the account: sign-in (with the provider's own code format and hint) and the account itself;
- actions: favourites, stars, comments and follows.

It also carries a `Capabilities` record so screens hide actions a provider doesn't offer. Failures are `FlipbookError`s of kind `offline`, `unreachable`, `signin`, `expired`, `forbidden`, `missing`, `rate`, `invalid` or `server`. Each screen shows its own copy for each kind and offers recovery: sign in, try again, or open the provider.

**The adapter.** `RexiMemoSource` calls the same-origin relay.
- It runs four requests at a time, sends no cookies or referrer, refuses redirects, and doesn't cache.
- After a `429` it pauses for `Retry-After`. Requests already queued for a slot check the pause again when their turn comes.
- A sign-in abandoned while its profile loads is not completed.
- A refused public read reports a server problem, not a reason to sign in.
- An expired or revoked sign-in is forgotten.

**The app.** `FlipbookApp` owns the page stack and its transitions: the top screen lifts like a top-bound pad and the touch screen slides, with reduced motion respected. It also owns d-pad focus, touch, sounds, repaint only of changed screens, and the accessible mirror. On exit it aborts every read, leaves every page, closes cached thumbnails and stops audio; a star, favourite, follow or comment already sent is left to finish. Grids show six flipbooks at a time and load only their thumbnails, so opening one costs about seven requests. Turning a page also loads the next page's thumbnails, unless 18 images have started loading in the last minute.

**Studio count.** `GET`/`POST /api/studio-interest` is backed by one SQLite Durable Object.
- The browser makes a random 128-bit token only when you say yes and sends it in a header. The object stores only its SHA-256 digest and the day it was counted.
- Each browser counts once and can withdraw.
- New votes are limited to six per network per day, keyed by a digest with a daily random salt. A Durable Object alarm at the next UTC midnight deletes that salt, the day's network buckets and each vote's link to its bucket, whether or not another request arrives.
- Taking a vote back the same day frees its slot in the network bucket it was counted in. Overlapping votes from one browser count once.
- Writes need the site's own `Origin`, JSON bodies of at most 64 bytes, and pass the Worker's per-address rate limit.
- The number shown is always the stored count.

## Performance

- Nothing loads until the icon is opened. In the startup bundle, Flipbook is only:
  - its menu icon and slots;
  - a one-line route on the shared lazy-route shim (`os/lazyRoute.ts`, also used by Shop);
  - the session and Studio keys that device erase clears.
- `FlipbookApp` (about 17 KB Brotli, with the title page, Watch and the adapter) loads on open.
- Help, Studio, sign-in, search, text entry and the viewer are separate chunks (`pageLoaders.ts`). Pressing or focusing their control starts the download, and Watch fetches the viewer's ahead of time unless Save-Data is on.
- The flipnote.js decoder (5.7 KB Brotli) is a separate lazy chunk that starts loading with the first animation file.
- Every chunk has a budget in `docs/benchmarks/download-baseline.json`.

## Licensing and privacy

- flipnote.js 6.3.1 is MIT, compatible with GPL-3.0-or-later ([notice](../client/public/licenses/flipnote.js.txt)).
- Flipbook's icon, illustrations, layout and sounds are original.
- Flipbooks belong to their creators on RexiMemo and are shown under [RexiMemo's terms](https://reximemo.net/terms). None ships with the app, and no test fixture ships.
- The sign-in (`dualscreen:flipbook-session`) is kept in this browser until it expires (30 days), you sign out, or device erase clears it.
- The Studio token (`dualscreen:studio-interest`) is created only when you vote, and device erase clears it. If storage is full or disabled, the token is kept in memory for the rest of the visit, so taking the vote back still works.
- Flipbook sends nothing to analytics.
- The [privacy page](../client/public/legal/privacy.html#flipbook) covers what RexiMemo and the relay receive, the sign-in, and the Studio count.

## Testing

- `tests/worker/community.test.ts` covers the relay:
  - the allow-list, methods and query cleaning;
  - whose key each route uses, and the missing or malformed key;
  - origin and fetch-site checks, and body limits;
  - the per-visitor limit, the shared gate's pace, and the pause after RexiMemo's `429`;
  - no-store streaming, and redirects and network failures.
- `tests/unit/apps/flipbook-reximemo.test.ts` covers the adapter against the relay fixture:
  - requests, credentials and attribution links;
  - the sign-in exchange, actions with the person's own credential, and sign-out and expiry;
  - the `429` pause for queued requests, an abandoned sign-in, and login-code formats.
- `tests/unit/apps/flipbook.test.ts` covers:
  - the app on RexiMemo: the title page asking for nothing, browsing through the relay, the unofficial notice, and the link-out allow-list;
  - the full flow through the real screens with the in-memory provider: browse, tabs, play, the sign-in wall and login code, star, favourite, comment, follow, search, and rate-limit and sign-in copy;
  - Studio, and generated animations decoding in flipnote.js.
- `tests/worker/studio-interest.test.ts` covers the Studio count.
- `tests/e2e/flipbook.spec.ts` runs against the production build, with the relay path answered in the browser by the RexiMemo fixture:
  - launch from the Lite menu and the Camera carousel;
  - browse, play (the decoder loads), the original-page link, sign-in with a code, a star and a favourite sent with the person's own credential, and none on public reads;
  - a sign-in and a Studio vote kept across reload;
  - B navigation, controls teardown, and no requests to any other host.

`tests/fixtures/flipbook/` holds:
- `reximemo.ts`, a stand-in for RexiMemo's API as the browser sees it through the relay;
- `source.ts`, an in-memory provider with five made-up creators and two channels;
- `ppm.ts`, a small `.ppm` encoder that generates 30 original animations.

None of it ships. To work on the screens without the API, run `npm run dev -w client` and open `/?flipbook=fixture`, or `/?flipbook=fixture-auth` to require sign-in (the code is `FX-TEST-0001`). That path is behind `import.meta.env.DEV` and is absent from production builds.
