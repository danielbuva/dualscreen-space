# Flipbook

Flipbook is a native console app for watching and joining in with community flip-book animations from [RexiMemo](https://reximemo.net/), through its official API ([docs](https://reximemo.net/api/docs)). Open **Flipbook** from the home menu on any model: it sits beside **Shop** on the DualScreen and Lite menus and after **Shop** in the Camera carousel.

RexiMemo calls its posts *flipnotes*. Inside the console they are called flipbooks, and the code keeps the API's names. The top screen is the stage: the animation, a creator's profile, a comment, or a preview of the focused item. The touch screen is the notepad you work from: tabs, thumbnails, the player's transport and the community actions. The d-pad moves focus, **A** selects, **B** goes back, **L/R** turn pages (or step frames while paused), **START** plays and pauses, **X** shows an animation's details and **Y** erases while typing. The **Flipbook controls** disclosure mirrors every screen as named browser controls with a status line and a text field for search, comments and login codes.

## What it does

| Area | Behaviour |
| --- | --- |
| Browse | **New**, **Popular** and **Hot** lists and **Channels**, six thumbnails a page, with the next page prefetched. |
| Play | The real `.ppm` file plays at its own frame rate with its background music and sound effects, honouring its loop flag. Pause, scrub, back to the first frame, loop on or off, details with an attribution link. The audio clock drives the frames while sound plays. |
| Creators | Profile with avatar, counts and bio. Their flipbooks and favourites. Follow and unfollow. |
| Comments | Read text and drawn comments. Write a text comment when signed in and the creator allows it. |
| Search | One query searches flipbooks, creators and channels, shown as three tabs from one request. |
| Stars and favourites | Give a yellow star. Add or remove a favourite. Both update at once and roll back if RexiMemo refuses. |
| Sign-in | Get a one-time login code on RexiMemo's API settings page and type it in. The code is exchanged for an access key that expires on RexiMemo's schedule. Two-step sign-out. |
| Studio | An interest check for drawing flipbooks in the console. It shows the real number of browsers that said yes. |

## Architecture

```
client/src/apps/flipbook/
  route.ts           menu route shim (the only part in the startup bundle)
  icon.ts            original menu icon
  FlipbookApp.ts     App + page stack, transitions, focus, input, controls mirror
  api/types.ts       domain types, FlipbookSource interface, failure kinds
  api/reximemo.ts    RexiMemo v1 adapter (the only module that knows the API)
  api/session.ts     access-key storage
  api/origin.ts      REXIMEMO_ORIGIN, shared with the CSP generator
  collection.ts      paged grids and lists, failure copy
  player.ts          flipnote.js decoder + Web Audio playback
  images.ts          bounded in-memory thumbnail cache
  pages/*.ts         home, flipnote, creator, channel, comments, search, text entry, account, studio
  studioInterest.ts  client for /api/studio-interest
  devFixture.ts      development-only fixture source (see Testing)
worker/src/StudioInterest.ts   Durable Object behind the Studio count
shared/src/studioInterest.ts   request and response contract for the count
```

Screens depend only on the `FlipbookSource` interface in `api/types.ts`: domain objects (`FlipnoteSummary`, `Creator`, `Comment`, …), a `FlipbookError` with a small set of failure kinds (`offline`, `unreachable`, `signin`, `expired`, `forbidden`, `missing`, `rate`, `invalid`, `server`) and a `Capabilities` record. `RexiMemoSource` is the only implementation. It reads every response field defensively, because the API documents its endpoints but not its response shapes. It never stores RexiMemo content, sends `credentials: "omit"`, `referrerPolicy: "no-referrer"` and `cache: "no-store"`, refuses redirects, runs at most four requests at once, and stops sending after a `429` for the `Retry-After` time (30 s if absent). To connect RexiMemo differently later (another origin, a proxy RexiMemo approves, a shared read key), change `api/origin.ts` and the adapter's constructor options. The screens and player stay as they are.

The Studio count is a separate Worker route, `GET`/`POST /api/studio-interest`, backed by one SQLite Durable Object. The browser makes a random 128-bit token only when you say yes and sends it in a header. The object stores its SHA-256 digest, so one browser counts once and can withdraw. New votes are limited to six per network per day, keyed by a digest with a daily random salt that is deleted the next day. Taking a vote back the same day frees its slot. Writes need the site's own `Origin`, JSON bodies of at most 64 bytes, and pass the Worker's per-address rate limit. The number shown is always the stored count.

## RexiMemo API limits found

- **Browser access isn't available yet.** Every v1 endpoint, reads included, answers `401` without a bearer key. Responses carry no CORS headers, and `OPTIONS` preflights return `501`. Until RexiMemo allows cross-origin requests from the app's origin, the shipped Flipbook shows *Can't reach RexiMemo*. Nothing in the client needs to change when it does. A permission request for a server-side proxy with a shared read-only key has been drafted for the owner to send. Building a proxy without that permission would break the rule against relaying third-party content.
- **Anonymous browsing is not possible.** Because reads need a key, the app explains that RexiMemo asks for a signed-in account and offers **Sign in**.
- **Response schemas are undocumented.** The adapter accepts common field names and nests, and missing data degrades the screen rather than failing it.
- **Stars**: only `yellow` is documented, so it is the only colour offered.
- **Comments**: no length limit is documented. Flipbook caps text at 200 characters and shows RexiMemo's own message if it refuses one.
- **Downloads**: Flipbook plays `file.ppm` without `download=1`, so watching doesn't count as a download.

## Not implemented

- Notifications list (the unread count from `/me` is read but not shown as a list).
- Uploading or drawing flipbooks. **Studio** only measures interest, and its link opens RexiMemo for posting.
- Drawn (memo) comments can be read, not written.
- Following lists, channel subscriptions and other endpoints the v1 docs don't list.
- A proxy or shared key, pending RexiMemo's answer.

## Performance

Nothing loads or connects until the icon is opened. The menu shim is about 0.7 KB Brotli. `FlipbookApp` (20.5 KB Brotli) loads on open, and the flipnote.js decoder (5.7 KB Brotli) loads with the first animation. Both have written budgets in `docs/benchmarks/download-baseline.json`. Leaving any page aborts its requests through one `AbortSignal` per page, and exit aborts everything, closes thumbnails and stops audio. Thumbnails are decoded into a 48-entry cache that lives only while the app is open. Screens repaint only when something changes.

The connection policy adds exactly `https://reximemo.net` to `connect-src`. Thumbnails and animation files are fetched as bytes and decoded in memory, so `img-src` and `media-src` are unchanged.

## Privacy and licensing

The access key is kept in `localStorage` (`dualscreen:flipbook-session`) and sent only to RexiMemo. The Studio token (`dualscreen:studio-interest`) is created only when you vote. Device erase clears both. Flipbook sends nothing to analytics. The [privacy page](../client/public/legal/privacy.html#flipbook) describes both.

Animations, profiles and comments belong to their creators under [RexiMemo's terms](https://reximemo.net/terms). Flipbook shows creator credit and links to each original page. flipnote.js 6.3.1 is MIT ([notice](../client/public/licenses/flipnote.js.txt)). Flipbook's icon, illustrations, layout and sounds are original.

## Testing

- `tests/unit/apps/flipbook.test.ts`: fixture files decode in flipnote.js, and the adapter against a fixture (browse mapping, failure kinds, `429` back-off, login code, revoked keys, community actions, no `download=1`, no credentials).
- `tests/worker/studio-interest.test.ts`: counting once, withdrawal, the per-network cap, and rejected cross-site or malformed writes.
- `tests/e2e/flipbook.spec.ts` (production build): browse, play, sign in, star, favourite, comment, follow, search, exit and relaunch on the Lite; launch from the Camera carousel and a real persistent Studio vote; unreachable, rate-limited and sign-in states.

The fixture in `tests/fixtures/flipbook/` generates 30 original animations across five fictional creators with a small `.ppm` encoder, and answers every documented endpoint. It ships nowhere. For development, `npm run dev -w client` then `/?flipbook=fixture` (or `fixture-auth` to require sign-in; the code is `RM-TEST-CODE-0001`) runs the real adapter against it. That path is behind `import.meta.env.DEV` and is absent from production builds.
