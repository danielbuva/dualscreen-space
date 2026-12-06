# Deployment and rollback

## Cloudflare v1 preflight

Verified on 2026-12-04 against Cloudflare's current platform documentation and the default production build at `b6918f0`. Workers Free supports static assets and SQLite-backed Durable Objects. The distribution fits. The Workers implementation, load test and cost projection follow this preflight.

| Workers allowance | Free | Paid |
| --- | --- | --- |
| Dynamic requests | 100,000/day | 10 million/month included, then $0.30/million. No fixed daily request limit. |
| CPU | 10 ms/invocation | 30 million CPU-ms/month included, then $0.02/million. 30-second invocation default, configurable up to 5 minutes. |
| Memory, startup and script | 128 MB, 1 second startup, 64 MiB uncompressed | Same |
| Outbound subrequests | 50 per invocation | 10,000 per invocation |
| Cron triggers | 5 per account | 1,000 per account |
| Static asset files | 20,000 per version | 100,000 per version |
| Static asset file size | 25 MiB per file | 25 MiB per file |

The Paid plan starts at $5 USD per account per month. Direct static asset requests are free and unlimited. A WebSocket upgrade is a Worker request. Relayed WebSocket messages are not Worker requests. Keep ordinary asset traffic on the static path. [Workers limits](https://developers.cloudflare.com/workers/platform/limits/) · [Workers prices](https://developers.cloudflare.com/workers/platform/pricing/) · [Static asset billing](https://developers.cloudflare.com/workers/static-assets/billing-and-limitations/)

| SQLite-backed Durable Object allowance | Free | Paid |
| --- | --- | --- |
| Requests | 100,000/day | 1 million/month included, then $0.15/million |
| Billable duration | 13,000 GB-s/day | 400,000 GB-s/month included, then $12.50/million GB-s |
| Rows read | 5 million/day | 25 billion/month included, then $0.001/million |
| Rows written | 100,000/day | 50 million/month included, then $1/million |
| Stored data | 5 GB per account | 5 GB-month included, then $0.20/GB-month |

Count upgrades, alarms and other DO requests, plus one billable request per 20 inbound data messages. Outbound messages and WebSocket protocol pings are free. Fixed application keep-alives handled by `setWebSocketAutoResponse` add no billable wall time. Duration uses the full 128 MB allocation while the object is active or cannot hibernate. An idle object eligible for hibernation accrues no duration, even before eviction. SQLite-backed key-value operations count toward row usage. Deletes and alarm scheduling count as writes. Free allowances reset at 00:00 UTC. [DO pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/) · [DO limits](https://developers.cloudflare.com/durable-objects/platform/limits/)

Use hibernatable server sockets, durable state and one-shot alarms so a quiet room can leave memory with its clients still connected. A later event reruns the constructor. A pending timer, outbound connection or unfinished request can prevent hibernation. Cloudflare currently evicts eligible idle objects after about 10 seconds. Local WebSocket hibernation is supported by the pinned Wrangler 4.171.0. Observed Workers billing remains a hosted preview check. [Hibernation API](https://developers.cloudflare.com/durable-objects/best-practices/websockets/) · [Lifecycle](https://developers.cloudflare.com/durable-objects/concepts/durable-object-lifecycle/)

The measured build contains 402 files including compression sidecars and 168 without them. All files fit both limits. The two core binaries and all eight mesh files were measured before encoding.

| Asset | Full bytes | Preview bytes |
| --- | ---: | ---: |
| Original DS mesh | 4,578,976 | 183,064 |
| DS Lite mesh | 5,669,584 | 162,248 |
| DSi mesh | 3,448,544 | 127,992 |
| DSi XL mesh | 5,628,000 | 135,176 |
| melonDS WebAssembly | 1,279,846 | |
| melonDS SIMD WebAssembly | 1,302,896 | |

Cloudflare lists browser-facing compression for HTML, CSS, JavaScript and `application/wasm`. Its documented list omits the mesh files' generic binary type. Preserve negotiated precompressed mesh delivery unless the hosted response confirms reliable edge encoding for it. Keep Brotli and gzip package budgets even where Cloudflare provides the encoding. [Compression MIME types](https://developers.cloudflare.com/speed/optimization/content/compression/) · [Static asset configuration](https://developers.cloudflare.com/workers/static-assets/binding/)

## Loopback load and cost estimate

Three runs per runtime used 32 four-person invitations and one full 16-member room. Each run delivered all 528 drawings, 1,776 peer copies, 528 sender echoes and 528 acknowledgements at about 46 drawings per second. Times below are the median of the three runs' sender-to-peer latency percentiles. [Load script](../scripts/benchmark-private-relay.mjs) · [Raw measurements](benchmarks/cloudflare-private-relay.json)

| Room size | Node `75832ed` p50 / p95 | Wrangler Worker p50 / p95 |
| --- | ---: | ---: |
| Four members | 4.43 / 8.64 ms | 16.03 / 20.24 ms |
| Sixteen members | 3.81 / 8.91 ms | 5.30 / 21.56 ms |

After 15 seconds with two live sockets, both received automatic pongs. A subsequent drawing caused a new constructor and preserved the sequence. Local Workerd trace spans totalled about 8.68 seconds across the 528 drawing handlers. These measurements characterize the loopback workload. The hosted smoke will check the actual edge, and billing data will verify metering on the selected account.

The estimate uses one 12-minute session, five drawings and three control messages per visit, with four visitors per room. It budgets one alarm and two initial mesh requests per visit. The five drawing handlers project about 30 SQLite row writes, from 3,174 writes across 528 measured handlers. Budget 40 writes per visit for drawings, admission, cleanup, key-value operations and alarm updates, with less than 5 GB retained. The estimated duration column covers drawing handler spans at the low end and the full measured active burst wall time at the high end. The latter includes intervals between messages and is conservative. The upper request figure also counts fixed application pings at 20:1 to cover request-meter uncertainty. Those pongs add no awake duration. Assumptions exclude Convex, custom domains, taxes and unrelated account usage. [Durable Objects billing](https://developers.cloudflare.com/durable-objects/platform/pricing/) · [Workers billing](https://developers.cloudflare.com/workers/platform/pricing/)

| Monthly visits | Worker requests | DO requests | Duration estimate | SQLite writes | Estimated monthly cost |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 1,000 | 3,000 | 2,400–4,800 | 10–453 GB-s | 40,000 | $0 Free |
| 30,000 | 90,000 | 72,000–144,000 | 308–13,584 GB-s | 1.2 million | $0 Free if daily use stays within quota |
| 300,000 | 900,000 | 720,000–1,440,000 | 3,081–135,837 GB-s | 12 million | $5.00–$5.15 Paid |

The 300,000-visit case averages 400,000 SQLite writes per day over 30 days, above Free's 100,000 daily writes. Other account traffic or concentrated launch days can reach the Free limits sooner. Check dashboard usage before changing plans. [Cloudflare metering](https://developers.cloudflare.com/billing/understand/usage-based-billing/)

## Architecture

Workers serves `client/dist` on the same origin as `/ws`. Static files use the asset path directly, including a rewrite that serves `/index.html` with HTTP 200 for the offline installer. The build hashes the exact inline preload for CSP, sets non-cacheable shell and worker responses, and marks hashed assets immutable. Binary meshes retain Brotli and gzip negotiation. The worker checks uncompressed integrity when staging the versioned offline shell. GPL binaries, their licences, source offer and attribution are part of the same asset version. [Static assets](https://developers.cloudflare.com/workers/static-assets/) · [Static headers](https://developers.cloudflare.com/workers/static-assets/headers/) · [Offline architecture](ARCHITECTURE.md#offline-builds-and-security-headers)

The router checks the upgrade origin, room code and rate limits before sending the socket to `idFromName(roomId)`. An opaque invitation code names one Durable Object and retains the four existing A–D canvas rooms, with the existing 16-member cap per room. New codes have 80 bits of randomness. The underlying seat, ordering, retry and replay logic is shared. The router applies per-address and random browser-ID upgrade limits, including the first connection that creates the room. Cloudflare's rate counters are approximate and per location. Durable Object seat and drawing limits still bound each room. [Rate Limiting binding](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/) · [Networking](NETWORKING.md)

The relay keeps bounded recent drawings and resume state in SQLite for reconnections and hibernation. Fixed keep-alives leave an eligible room asleep. A one-shot alarm expires disconnected seats and clears abandoned room state. Game files, game filenames, identifying hashes, saves and artwork stay local. Invocation logs are disabled and query-string redaction is enabled. Private report records exclude invitation codes, drawings and source addresses. Confirm the hosted report fields and retention using a synthetic report during preview verification. [Workers Logs](https://developers.cloudflare.com/workers/observability/logs/workers-logs/) · [Privacy notice](../client/public/legal/privacy.html)

### Release flags

Public room discovery is closed by default. Hosted sync and RetroAchievements remain disabled. Feedback copy and download work in every environment. Production enables explicit GitHub issue submission with the Worker flag `FEEDBACK_SUBMISSION` and matching Worker and Convex `FEEDBACK_SECRET` values. The private preview uses `FEEDBACK_PREVIEW_PROBE` for the fixed, authenticated synthetic test during its approved window. The separate public-room preview pairs its own Worker with a matching Convex deployment using `RELAY_SECRET`. The Worker alone holds `COHORT_KEY`. [Public room operations](PUBLIC_ROOMS.md) · [Release scope](V1_GOAL.md#release-gates) · [Feedback setup](OWNER_ACTIONS.md#github-issue-submission)

### Public rooms preview

Provision the isolated `public-preview` Worker and its corresponding Convex deployment. Keep production public admission closed until local release gates, hosted escalation and reversal, recovery and provider usage checks pass and the owner confirms the pinned release. The public-room operations runbook covers the emergency closure, owner-only Convex queue, receipts and Free-plan estimates. [Public room operations](PUBLIC_ROOMS.md) · [Owner setup](OWNER_ACTIONS.md#needed-for-public-rooms)

### Production monitoring and limits

The production schedule checks the public apex page, a hashed JavaScript file discovered from the page, and a private WebSocket join and echo every 15 minutes. Failures log the failed checks with fixed labels. A singleton SQLite Durable Object records the last alert attempt and caps email attempts to one per six hours. At 30 days per month the schedule runs approximately 2,880 times, with one synthetic private socket per tick. The alert email is free on the Workers Free plan when the destination is verified. Local tests simulate email and use real Workerd WebSockets. Cron execution on the public edge and delivery to the operator remain launch checks. [Cron triggers](https://developers.cloudflare.com/workers/configuration/cron-triggers/) · [Verified recipients](https://developers.cloudflare.com/email-service/platform/changelog/) · [Dashboard setup](OWNER_ACTIONS.md#production-domain-and-monitoring)

A sampled client error uses one KV write in a separate production namespace and expires after 30 days. The browser samples 5% of page loads, with one report per sampled page. The endpoint rate limits to five accepted attempts per minute per Cloudflare location and validates the record server-side. At 300,000 visits, even one error on every sampled page would average 500 writes/day over 30 days. Cloudflare Free allows 1,000 KV writes per day across the account. Geographically distributed abuse or traffic spikes can exceed this allowance. Monitor KV writes alongside Worker and Durable Object usage. The existing relay cost table covers relay traffic and excludes optional operational features. [KV limits](https://developers.cloudflare.com/kv/platform/limits/) · [KV expiration](https://developers.cloudflare.com/kv/api/write-key-value-pairs/#expiring-keys)

Web Analytics runs on the apex only, with a manual site token and automatic injection disabled. It measures visits from a fixed, isolated document with the app referrer suppressed. Page performance reported by that document describes the analytics frame. Reference-machine timings remain the release performance record. [Manual beacon setup](https://developers.cloudflare.com/web-analytics/get-started/web-analytics-spa/) · [Runtime measurements](PERFORMANCE.md#runtime-budgets)

## Local verification

```sh
npm ci
npm run typecheck
npm test
npm run build
npm run test:worker
node scripts/check-downloads.mjs
E2E_PREBUILT=1 npm run test:e2e -- --workers=1
```

Build first, then run `npm start` for Wrangler on port 8787, or `npm run dev` to build and start together. The browser suite and relay load checks use Wrangler's test environment with local-only diagnostics. The production and preview dry runs resolve separate room namespaces and rate limit counters. Only the test environment allows the higher synthetic loopback concurrency.

Local security review covered CSP, origin checks, invite isolation, rate and size limits, replay and block handling of bounded drawing descriptions, private report field exclusions, and disabled public routes. Preview fixtures keep normal feedback local. Production feedback consent and diagnostics have separate gated checks. Verify the hosted edge and logging separately on preview. [Release smoke](../scripts/check-release.mjs) · [Protocol tests](../tests/unit/protocol.test.ts) · [Worker tests](../tests/worker/private-room.test.ts)

## Preflight and deploy

Open feature pull requests into `preview` as drafts while work is in progress: CI skips draft pull requests entirely, and marking one ready for review runs it once. Merge only after that run passes. `Deploy Workers` publishes the private preview on each push to the long-lived `preview` branch. Applying `cloudflare-public-preview` to a `preview` → `main` pull request deploys the isolated public preview. Each job verifies standard CI before deploying the Worker. Public preview and production also checkpoint their named Convex deployment and push functions using the protected environment key. Production deploys from `main`: merging the release PR (`preview` → `main`) starts the deploy, which waits for owner approval on the protected `production` environment. A manual dispatch with the exact `main` SHA still works, for example to redeploy. The `Release PR` workflow reopens the `preview` → `main` pull request whenever `preview` gets work `main` lacks; merge it with **Create a merge commit**, not squash, so both branches keep one history. It needs Settings → Actions → General → "Allow GitHub Actions to create and approve pull requests". It uses the dashboard-managed `https://dualscreen.space` Custom Domain and starts with public admission closed for smoke checks. Rotate `/.well-known/security.txt` before its November 1, 2027 expiry. [Exact launch commands](LAUNCH.md) · [Cloudflare GitHub Actions](https://developers.cloudflare.com/workers/ci-cd/external-cicd/github-actions/)

Retain the deployed commit, Worker version ID, origin and offline cache ID. Verify the preview invitation with two independent networks before the owner runs the real-phone checklist. The local browser, performance and hibernation results document desktop loopback only. [Physical checklist](DEVICE_CHECKLIST.md)

## Rollback and recovery

Select an earlier verified Worker version with compatible Durable Object bindings and class lifecycle. Close production public admission before a production rollback. The plain dashboard placeholder predates the first Durable Object migrations, so use a verified compatible version as the rollback target. Cloudflare retains the 100 most recent versions. Versions older than 30 days can be deleted. A rollback changes code and assets but leaves SQLite and Convex data in place. [Worker rollback rules](https://developers.cloudflare.com/workers/versions-and-deployments/rollbacks/) · [Durable Object storage](https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/)

```sh
npx --no-install wrangler deployments list --env "$WORKERS_ENV"
npx --no-install wrangler rollback "$WORKER_GOOD_VERSION" --env "$WORKERS_ENV" --message "Verified rollback rehearsal"
node scripts/check-release.mjs --expect-private-only "$APP_ORIGIN"
```

Verify fresh navigation, the prior offline cache ID and private messaging, then restore and recheck the selected release candidate on the rehearsal environment. Rehearse Convex restore on a separate disposable deployment, following the targeted recovery runbook. [Convex recovery](CONVEX_RECOVERY.md#hosted-procedure) · [Launch sequence](LAUNCH.md#5-rollback-and-convex-restore)

## Verification status

The migration passed 539 unit tests, four Workerd integration tests, typecheck, preview and production dry-run packaging, and the local private-only smoke. The full Chromium/WebKit run passed 282 tests with 28 configured skips. All six opt-in public and erasure checks passed through a separate local service and disposable Convex fixture. Both the default 109-group and public opt-in 111-group compressed budgets passed.

Local review covered origin checks, invite entropy, frame bounds, isolation, resume, hibernation, expired-state deletion, disabled routes, CSP and distribution integrity. Hosted edge verification, report metadata, recovery rehearsal, and approval on real phones remain open. [Local rollback receipt from the prior transport](benchmarks/rollback-loopback-ad412ee.json) · [Offline save receipt](benchmarks/offline-save-rollback-68f094c.json)

The branded candidate passed local security review of the fixed diagnostic
schema, bounded body, exact origin and TTL, the sandboxed analytics request,
the authenticated feedback fixture and the restricted health-email binding.
The locked dependency audit reported zero advisories. The default, feedback-only
and production analytics builds passed 112 Brotli and gzip checks each.
The isolated public fixture build passed 114. Hosted permissions, log redaction,
collector acceptance and mail delivery still need the launch checks.
[Worker checks](../tests/worker) · [Analytics request evidence](benchmarks/web-analytics-isolation.json) · [Launch checks](LAUNCH.md)
