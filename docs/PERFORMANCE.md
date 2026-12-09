# Performance benchmarks

## Production download budgets

CI builds with a Vite manifest and checks both Brotli and gzip against the
[measured baseline](benchmarks/download-baseline.json). The check uses the
precompressed files the server sends and counts the original bytes when a
file has no compressed variant. Local reproduction uses Node 22 and `npm ci`.

```sh
npm run build -w client -- --manifest
node scripts/check-downloads.mjs
```

The flat view includes HTML, CSS, the entry's static imports and the install
metadata linked from the page. Each 3D
view adds the Stage and the selected model dependency graph, the geometry
worker, both mesh downloads and the largest matching stock poster. Shared
files count once per view. The 3D totals budget a cold load that downloads
both meshes. The runtime may skip the poster, cancel the preview or use
cached geometry. The DS Lite baseline is 1,718,303 B Brotli and
1,910,890 B gzip after [predicted mesh attributes](#predicted-attributes-in-the-high-models),
down from 2,106,792 B and 2,441,154 B, and from 2,928,478 B and 3,099,108 B
before that. The flat reference
remains 114,678 B Brotli and 134,064 B gzip. An early preview build with
install metadata measured 118,828 B Brotli and 139,207 B gzip.

Each model's code and meshes, every stock poster, lazy chunk and worker
entry, the installable shell and both melonDS variants have separate limits.
The core budget counts the bytes loaded in addition to the entry. Dynamic chunks
use their manifest source or logical names, so ordinary content hash changes
do not require baseline edits. `node scripts/check-downloads.mjs --measure`
prints the current measurements. New groups need measured entries. A
regression above 5% requires an exception in the baseline with the group,
the reviewed byte limit for each affected encoding, and the reason. Lower
the baseline after a verified size improvement to protect it from regressions.

The gate also runs the distribution asset check after the build. CI uses the
checked build for Chromium and WebKit tests.

Moving card management and the accessory picker out of the initial interface
brought the combined shell, environment and backup candidate to 120,318 B Brotli
and 140,853 B gzip for the default Flat view, from 120,969 B and 141,585 B at
`e098ea1`. Game cards and the system controls dialog remain available in the
versioned offline shell. The measured offline group grew from 133,402 B and
154,899 B to 135,334 B and 157,070 B.

The v1 install assets now use lossless PNG re-encoding and a compressed
manifest. The 192 px icon went from 2,297 to 2,241 B and the 512 px icon from
6,763 to 6,389 B, with identical decoded RGBA pixels. The production Node
22.23.5 relay served the same 396 B manifest as 206 B Brotli and 233 B gzip.
The larger opt-in `12daf7a` package measures 121,808 B Brotli and 142,993 B
gzip for Flat, and 137,259 B Brotli and 159,676 B gzip for the offline shell.
Both build configurations use these measured limits. [Download budgets](benchmarks/download-baseline.json)

The opt-in `b33774a` guard changes those groups to 121,981 B Brotli and
143,032 B gzip for Flat, and 137,442 B Brotli and 159,719 B gzip for the
offline shell. This adds 173 B and 183 B Brotli to the two groups and saves
about 1.54 MB of cold mesh transfer in the measured software-renderer case
below.

The opt-in `43cd558` focus fixes measure 121,924 B Brotli and 143,053 B gzip
for Flat, and 137,436 B Brotli and 159,774 B gzip for the offline shell. The
modal styles load with the existing Controls chunk. [Download limits](benchmarks/download-baseline.json)

Six local Chromium Metal pairs measured 332 ms cold and 114 ms returning
for the first visible console on both revisions. The largest paired timing
increase was 2.07%, for cold final geometry. A separate exact workload
probe completed 182 drawing and 182 gameplay renders with 16.7 ms median
animation callbacks in both workloads. [Startup pairs](benchmarks/startup-metal-43cd558.json) · [Workload sample](benchmarks/runtime-metal-43cd558.json)

The combined `30a2199` build adds the DSi brightness controls and cancels a
final geometry worker when software Auto has already chosen Low. The larger
opt-in Flat group measures 122,128 B Brotli and 143,314 B gzip, and its offline
shell measures 137,608 B and 160,023 B. This adds at most 261 B to either Flat
encoding and 249 B to either offline encoding. The maximum lazy loader sizes
are 2,829 B Brotli and 3,118 B gzip. Its comparison trace avoids transferring
6,559,742 B of expanded geometry to the page. The Feedback border adds 9 B
above its previous gzip limit. Each affected ceiling is limited to the measured
bytes across the two production builds. [Download limits](benchmarks/download-baseline.json) · [Worker trace](benchmarks/startup-adopted-779adf0.json)

Six alternating Chromium Metal pairs on the same desktop compared
`ad412ee` with `30a2199`. The standalone medians for the first visible
console were 332 and 328 ms cold and 116 and 114 ms on return. The
corresponding paired changes were −0.60% and 0.00%. Every measured startup
endpoint stayed within 5% by paired median. One exact candidate workload
sample recorded 182 actual WebGL renders each for drawing and gameplay. The
median callback interval was 16.7 ms in both, and the homebrew core ran at
88.17 fps unthrottled. [Combined startup comparison](benchmarks/startup-metal-30a2199.json) · [Workload trace](benchmarks/runtime-metal-30a2199.json)

The `95a48a8` touch and layout build measures at most 122,213 B Brotli and
143,308 B gzip for Flat, and 137,692 B and 160,023 B for the offline shell.
The opt-in DSi code measures 25,596 B Brotli. The lazy environment controls
return below their standard limit. The verified maxima from the two builds
set the revised limits. [Download limits](benchmarks/download-baseline.json)

The same combined build reproduced the startup improvement in another six
local 4× Chromium SwiftShader pairs. Returning FCP moved from 220 to 216 ms,
and the saved poster from 304 to 242 ms. The first inset measurement went
from 35.7 ms to near zero. In six native Metal pairs, the returning visible
console stayed at 112 ms and the returning final model rose by 4.72% by
paired median. All measured startup changes stayed within 5% in the native
profile. Drawing and gameplay each completed 182 actual WebGL renders with
16.7 ms median callback intervals. [Paired startup trace](benchmarks/startup-touch-layout-95a48a8.json) · [Metal workload](benchmarks/runtime-metal-95a48a8.json)

For `0a1a7ce`, the larger opt-in Flat group measures 122,153 B Brotli and
143,306 B gzip. The offline shell measures 137,681 B Brotli and 160,070 B
gzip. The lazy Games card panel’s focus-leave dismissal sets its measured
ceilings at 2,436 B Brotli and 2,759 B gzip across both builds.
[Download limits](benchmarks/download-baseline.json)

The `aa7a2d4` compact Controls build measures at most 122,131 B Brotli and
143,308 B gzip for Flat, and 137,665 B and 160,056 B for the offline shell.
The lazy Controls group measures 1,490 B Brotli and 1,754 B gzip. Its exact
ceilings account for the compact mapping width and keyboard focus outline.
In six local Chromium Metal pairs, the first visible console measured
330 → 332 ms cold and 112 ms on both returning profiles. The largest
paired increase was 2.38% for cold FCP. [Download limits](benchmarks/download-baseline.json) · [Startup pairs](benchmarks/startup-metal-aa7a2d4.json)

The `61b7a5b` package reserves visible status space in the lazy Controls
dialog at short viewport heights. The two measured packages put that
group at up to 1,636 B Brotli and 1,937 B gzip. The larger opt-in Flat view
measures 122,129 B and 143,312 B, and its offline shell measures 137,665 B
and 160,076 B. [Download limits](benchmarks/download-baseline.json)

The `0fff5ab` focus-margin update sets the lazy Controls ceilings at
1,656 B Brotli and 1,953 B gzip across both packages. The opt-in Flat
view measures 122,284 B and 143,315 B, and its offline shell measures
137,824 B and 160,090 B. Both packages passed the compressed limits and
the distribution check. [Download limits](benchmarks/download-baseline.json)

An opt-in build experiment moved the ROM header parser into the lazy
Games path. Flat first view fell by 352 B Brotli and 519 B gzip with the
same two initial JavaScript resources. Installing the parser for offline
use raised the shell by 495 B Brotli and 389 B gzip, exceeding both shell
limits. The experiment ended before browser timing and the bundle stayed
as shipped. [Build measurements](benchmarks/bundle-nds-trial-8a07e7c.json)

The `68f094c` build packs the authored screen font into row masks at
bundle time. It removes 11,595 decoded bytes from the default JavaScript
entry with the same static dependency count. Against the otherwise matching
`9da784a` build, Flat first view fell by 449 B Brotli and 657 B gzip in the
default package and 436 B and 637 B in the opt-in package. The opt-in
offline shell fell to 137,535 B Brotli and 159,820 B gzip. The glyph tests
compare pixels, metrics, fallback and drawing calls against the editable
rows. [Package measurements](benchmarks/bundle-font-68f094c.json) · [Glyph parity](../tests/unit/screen-font.test.ts)

Chromium and WebKit drove the physical-style firmware and PictureChat
controls at matched wall times. All 32 full LCD comparisons were pixel
identical, including the clock, accented and Japanese text, missing-glyph
fallback, opposite cursor phases and an echoed message. Each raw LCD
also matched its visible Flat canvas. [LCD pixel comparisons](benchmarks/screen-font-lcd-parity-68f094c.json)

## Retained console models

`node scripts/retained-model-benchmark.mjs` compares a profile that permits one
parked model with a profile that remounts after switching. These are headless
Chromium 159 desktop simulations on an Apple M2 Pro with ANGLE Metal, a
1100 × 760 viewport and DPR 1. Each rate has three alternating revisits.
Times run from selection to the return of `gl.render` for the final model.

| CPU | Remount median | Retained median | Retained next-frame revisits |
| --- | ---: | ---: | ---: |
| 1× | 45.8 ms | 9.9 ms | 3/3 |
| 4× | 72.6 ms | 15.5 ms | 3/3 |

With the DS Lite parked behind the original DS at 4×, the incremental heap
after five seconds and forced GC was 330,188 B, typed-array backing storage
12,437 B, and tracked WebGL vertex and index buffers 12,416 B. These buffer
counts exclude textures, programs and driver overhead. Eight fixed-camera High
views matched the baseline. Low-memory browsers and browsers without a memory
hint use the remount path. [Physical test checklist](DEVICE_CHECKLIST.md).

Serve a `VITE_SCENE_HOOK=1` production build on port 8997 and run
`node scripts/retained-model-benchmark.mjs http://localhost:8997 3 4` to
repeat the 4× run.

## Runtime benchmarks

From the repository root, with the existing dependencies and Playwright Chromium installed:

```sh
node scripts/bench/run.mjs
```

The script builds production, serves a private copy of the client bundle from the built Node server on loopback port 8920, and shuts down the server at the end. It prints JSON followed by a Markdown table. Allow about two to three minutes. The script raises the server's per-IP connection limit because all 200 clients share loopback.

The server phase was repeated independently on the Node 22 relay with private
block, replay and drawing-report visibility. All 600 synthetic messages reached
their expected peers with 2,328 deliveries across 52 rooms and 13 sessions.
Complete fanout measured 1.03 ms at p95, with 1.11% mean CPU on one core during
the 30-second load. This was loopback on the development Mac. [Load profile](../scripts/bench/run.mjs)

## Runtime budgets

The report keeps drawing render counts, per-screen uploads, draw calls and triangles per render alongside the frame intervals. These counters come from the same stroke used for the timing.

The [Runtime performance workflow](../.github/workflows/runtime-performance.yml)
builds the candidate and the pinned [reference](benchmarks/runtime-baseline.json)
on the same Linux runner. The builds take turns on the same localhost origin.
The job measures six pairs in alternating order with fresh browser contexts,
using headless Chromium and SwiftShader at 800 × 600, DPR 1,
30 ms simulated RTT and 25 Mbps simulated downlink. The browser profile blocks
the service worker so the background installer and release caches do not affect
the HTTP/IndexedDB measurements. This is a desktop software-renderer simulation.
The [physical-device checklist](DEVICE_CHECKLIST.md) remains separate.

- The cold profile measures first contentful paint, first console and time to
  the completed default model. The first console records the poster's Element
  Timing when available, or the first presented live frame. The returning
  profile primes High geometry and measures the same timings, then switches
  from DS Lite to original DS to time the visible response and final swap.
- After switching and settling, the runner measures the main application's JavaScript
  heap and backing storage through CDP after garbage collection. It counts WebGL
  vertex and index allocations across the active scene and retained geometry.
  Textures, framebuffers, driver memory, worker heaps and process RSS need other probes.
- Frame timing budgets use the median animation-frame gap with the powered-off
  console at rest, while drawing on its virtual touch screen and while playing
  the repository's own `stress-3d.nds` homebrew in the 3D scene. The report
  includes the 95th percentile for tail diagnosis. In a clean, byte-identical
  Desktop SwiftShader A/A pair, drawing p95 differed by 37% even after fixing
  the viewport and origin. Drawing and gameplay must produce real screen-texture
  uploads. Both revisions collect at least 20 actual scene renders in each
  active sample, extending the default 3-second window up to 50 seconds on
  slow runners. A sample that exhausts its window before completing the workload
  fails the comparison. The harness gives each variant up to 180 seconds to
  finish setup and deliver its measurements, within the 60-minute comparison
  deadline and 70-minute CI job. Incomplete reports identify the last phase
  reached and when it started. Emulator throughput uses that same game and
  the production melonDS worker in unthrottled mode after the normal paced sample.

The gate fails when the median per-pair regression exceeds 5%. For emulator
throughput a decrease is a regression. A failing first batch adds four more
pairs and evaluates the combined set against the same limit. Results above
the limit are reported as consistent regressions when supported by a
one-sided paired sign test at 5% per metric. Mixed results above the limit
fail as inconclusive. Missing metrics also fail the run. An intentional
tradeoff requires a per-metric limit, written
reason and measurement reference in the pinned policy. The workflow publishes
the raw samples, environment and per-metric result as an artifact. Update the
reference only with a paired report that establishes the new budget.

To run locally after installing Playwright Chromium, from the candidate:

```sh
reference="$(mktemp -d)/reference"
revision="$(node -p 'require("./docs/benchmarks/runtime-baseline.json").revision')"
git worktree add --detach "$reference" "$revision"
(
  cd "$reference"
  npm ci
  VITE_SCENE_HOOK=1 npm run build
)
VITE_SCENE_HOOK=1 npm run build
node scripts/check-runtime.mjs "$reference" "$PWD" --out /tmp/dualscreen-runtime.json
```

### Hosted runtime pass for the previous candidate

GitHub Actions passed all 15 runtime metrics for PR head `1d88f24` (CI merge `864b571`) against `e58d1f6`. The first six alternating pairs were within the 5% limits, so the workflow did not extend to ten. Median paired change was −11.20% cold and −4.42% returning for the first visible console. Drawing frame interval changed −1.93%, gameplay +0.44%, and core speed −0.49%. The renderer was headless Linux Chromium with SwiftShader. [GitHub run](https://github.com/danielbuva/dualscreen-space/actions/runs/47236329461) · [Full report](benchmarks/runtime-hosted-1d88f24.json)

The first hosted runtime job for `6636750` stopped on its pinned reference before opening a candidate tab. The reference produced 18 renders and 17 touch-screen uploads in 30 seconds. The follow-up gave active samples 40 seconds to collect the same 20 real renders. A deterministic test reproduces this cadence and reaches 20 renders at 33.4 seconds. The retry completed the reference, then the candidate reached the old measurement deadline before the first pair finished. The follow-up allowed up to 180 seconds per revision within a 35-minute comparison. Incomplete reports identify the pair, revision and last phase reached. [Hosted workload failure](https://github.com/danielbuva/dualscreen-space/actions/runs/47242143358/job/144735473176) · [Sampler regression](../tests/unit/runtime-workload.test.ts)

The hosted run for PR head `0f144ac` completed ten pairs. Thirteen metrics met
the limit. Returning first-console time rose 11.04% by paired median
(standalone medians 126 and 130 ms), and the gameplay callback interval rose
5.88% (both standalone medians 300 ms). Six of ten pairs exceeded the limit
for each metric, leaving both inconclusive. Every variant completed 20 actual
drawing and 20 gameplay renders. The report records the separate budget failure.
[Hosted job](https://github.com/danielbuva/dualscreen-space/actions/runs/47251067166/job/144766611364) · [Raw report](benchmarks/runtime-hosted-0f144ac.json)

The run for `d5e2aa5` completed eight pairs. The 35-minute comparison
deadline expired during gameplay on the ninth reference arm. Fourteen
metrics were within range in the partial report. Returning first-console
time was inconclusive at +15.54% by paired median, with standalone medians
of 128 and 148 ms. The follow-up raised the comparison limit to 50 minutes within a 60-minute job.
Each variant has up to 180 seconds, and the sample still requires 20 real
renders and the LCD uploads in both active workloads. [Hosted job](https://github.com/danielbuva/dualscreen-space/actions/runs/47255463373/job/144782142752) · [Partial report](benchmarks/runtime-hosted-d5e2aa5-incomplete.json)

The setup now uses native Enter on the same Games and Insert actions. It
waits for physical seating, a closed panel and at least 30 core frames before
timing gameplay. In a local SwiftShader A/B, game setup took 10.75 to 8.24
seconds on the pinned reference and 10.30 to 8.50 seconds on the candidate.
Physical seating still accounted for about seven seconds in the candidate.
[Setup code](../scripts/runtime-profile.mjs)

Reports include the source of the first visible console and its live
frame timing. The active workload traces distinguish animation callbacks,
scene-render calls and individual LCD uploads. Gameplay includes draw and
triangle counts. The gate uses the existing timing metrics and 5% limits.
A local SwiftShader run recorded 20 draws in each active workload, accounted
for 19 touch-screen drawing uploads and 20 gameplay uploads on each screen,
and measured 78 draw calls and 285,858 triangles per gameplay render.
[Runtime report code](../scripts/runtime-profile.mjs) · [Sampler checks](../tests/unit/runtime-workload.test.ts)

The hosted Linux SwiftShader comparison for PR head `b990c3c` (CI merge
`929f53a`) passed all 15 metrics at the 5% limits in six alternating pairs.
All 12 observations completed 20 scene renders in each active workload.
The minimum observed upload counts were 19 bottom LCD uploads while drawing
and 17 uploads on each LCD while playing. The comparison took 16 minutes
55 seconds, including the reference and candidate observations.

| Metric | Reference median | Candidate median | Paired change |
| --- | ---: | ---: | ---: |
| Cold first visible console | 1,778 ms | 328 ms | −81.51% |
| Returning first visible console | 112 ms | 118 ms | +0.12% |
| Returning final geometry | 1,342 ms | 1,187 ms | −10.93% |
| Drawing callback interval | 699.95 ms | 683.35 ms | −1.19% |
| Gameplay callback interval | 241.70 ms | 258.35 ms | +0.02% |

Paired change is the median of each pair's percentage change. The measured
renderer and network profile are desktop simulations. [Hosted job](https://github.com/danielbuva/dualscreen-space/actions/runs/47258028608/job/144797665506) · [Raw report](benchmarks/runtime-hosted-b990c3c.json)

The `65d8125` hosted comparison completed ten pairs under the same limits.
Twelve metrics passed. Returning FCP (+7.28%), returning first console
(+15.78%) and the gameplay animation callback median (+7.13%) exceeded 5%
with mixed paired results. Every observation completed 20 actual drawing and
20 gameplay renders. The paired gameplay render-submission median changed
+4.86% and time to finish the 20-render sample changed −2.67%. Those trace
measurements describe frame submission and callback timing. The three
inconclusive metrics keep this run's gate open. [Hosted job](https://github.com/danielbuva/dualscreen-space/actions/runs/47263684040/job/144809037600) · [Raw report](benchmarks/runtime-hosted-65d8125.json)

Each of the 20 hosted returning visits showed its saved image first. The
paired FCP delay was 8 ms and the FCP-to-poster gap grew by 16 ms. Ten local
SwiftShader pairs comparing the `b990c3c` and `65d8125` clients measured zero
paired change in both intervals and a 2 ms improvement in first console.
The candidate let the saved image paint before the synchronous WebGL probe
in nine of ten local returns. The hosted paint endpoints leave the source
of the delays unresolved. [Local phase trace](benchmarks/runtime-swiftshader-warm-65d8125.json)

The `d906680` follow-up completed ten pairs with 20 actual drawing and 20
gameplay renders in every observation. Fourteen metrics passed. Returning FCP
was 108 ms on the reference and 116 ms on the candidate by standalone median.
Its paired increase was 7.41%, with eight pairs above 5% and a one-sided sign
test of 0.0547. The gate classified that result as inconclusive. In the same
pairs the saved poster was the first console image in all 20 visits, appeared
10 ms sooner by paired median, and followed FCP 18 ms sooner. Returning final
geometry was 9.51% sooner by paired median. Headless Chromium used SwiftShader
on the GitHub Linux runner. [Hosted job](https://github.com/danielbuva/dualscreen-space/actions/runs/47266850131/job/144825623227) · [Raw report](benchmarks/runtime-hosted-d906680.json)

Subsequent artifacts record native navigation and entry-script milestones,
resource transfer bytes, the poster load timestamp when it is available,
and observed long tasks that start before the final model. The report can
show a late response or busy main thread alongside the existing paint and
render timings. The gate evaluates the same 15 metrics. [Artifact collector](../scripts/runtime-profile.mjs) · [Collector tests](../tests/unit/runtime-startup.test.ts)

The `ad412ee` hosted run completed ten alternating pairs and recorded 20
actual drawing and 20 gameplay renders per observation. Thirteen metrics
passed. Returning FCP (+8.17%) and first visible console (+9.26%) each
exceeded 5% in six pairs and were inconclusive. Standalone medians were
98 and 108 ms for returning FCP, and 108 and 118 ms for the visible console.
All 20 returning visits showed the saved poster first.

The median paired warm entry-script response end changed by +0.05 ms.
The interval from that response to FCP grew by 7.0 ms, and the end of
DOMContentLoaded shifted by +5.35 ms. The saved image loaded 5.15 ms later.
The paired FCP-to-poster interval had zero median change. These timings
locate the difference between resource delivery and page paint on the
headless SwiftShader runner. [Hosted job](https://github.com/danielbuva/dualscreen-space/actions/runs/47273034476/job/144842095890) · [Raw report](benchmarks/runtime-hosted-ad412ee.json)

The `8f21e05` hosted run completed ten pairs and passed 14 of 15 limits.
Returning FCP remained inconclusive at +7.69%, with an 8 ms paired median
increase and seven pairs above the limit. Warm entry-script response end
moved 1.05 ms earlier, while its interval to first paint grew 6.95 ms.
Every warm visit used its saved poster. The first visible console passed its
limit, and cold first console improved by about 1.8 seconds by paired
median. Each observation completed 20 drawing and 20 gameplay renders.
[Hosted job](https://github.com/danielbuva/dualscreen-space/actions/runs/47277008738/job/144853826258) · [Raw report](benchmarks/runtime-hosted-8f21e05.json)

The hosted comparison of PR head `7753669` archived seven complete pairs.
Each completed observation recorded 20 real drawing and 20 gameplay
renders. In pair eight the pinned reference produced 19 scene renders and
19 bottom-screen uploads in 40,282 ms, reaching the drawing sample cap.
The comparison exited incomplete. Returning FCP (+6.06%) and median
gameplay frame interval (+24.98%) were inconclusive in the partial sample,
with four of seven pairs above each limit. Every complete warm visit used
its saved poster, and the paired median first visible time moved 4 ms
earlier. [Hosted job](https://github.com/danielbuva/dualscreen-space/actions/runs/47280220515/job/144868170511) · [Partial report](benchmarks/runtime-hosted-7753669-incomplete.json)

The next hosted run for `92cfa87` archived nine complete pairs. It reached
the older 50-minute comparison deadline as the pinned reference entered
the drawing sample for pair ten. Each complete observation recorded
20 scene renders in both active workloads. Returning FCP was the only
metric with an inconclusive result above its limit (+6.06%, five pairs
above 5%). Its paired median changed +8 ms. Cached entry response end moved
+0.9 ms and the interval from that response to first paint grew +6.6 ms.
All returning visits showed their saved poster and paired first visible
time moved +4 ms. [Hosted job](https://github.com/danielbuva/dualscreen-space/actions/runs/47284750517/job/144886278215) · [Partial report](benchmarks/runtime-hosted-92cfa87-incomplete.json)

A local Chromium trace comparing `8f21e05` with the pinned reference
reproduced the frame delay at 4× CPU throttling. The candidate’s initial
HUD inset read forced roughly 35 ms of layout. Its resize observer then
read the same bounds after layout. Commit `164036c` uses that observer’s
first delivery for the initial measurement.

In eight local 4× pairs against `8f21e05`, the initial forced read fell from
35.7 ms to near zero. Paired FCP changed −4 ms, and the saved poster’s median
went from 304 to 240 ms. In eight separate native Metal pairs, returning FCP
was 4 ms later and the saved image 2 ms later. Both paired increases stayed
within 5%, and all candidate images painted ahead of live 3D. Chromium and
WebKit checked saved and stock framing at changing viewport sizes. A separate
Chromium run froze and resumed the document with a viewport change. Phone
lifecycle and timing remain pending. [Local traces](benchmarks/startup-layout-164036c.json)

Six local Chromium SwiftShader pairs of exact normal `7753669` against the
pinned reference both measured 104 ms median returning FCP at native CPU
speed. Six 4× pairs measured FCP 10 ms later and the saved console poster
56 ms earlier by paired median. At 4×, cached entry response to root lookup
shifted +9.45 ms. The difference before entry evaluation was +8.05 ms, and
entry evaluation to root lookup was +1.07 ms. The device lease had resolved
before the root lookup, and storage reads and 2D context creation showed
little change. All 24 visits painted the matching saved poster. This trace
covers navigation through the poster, and the hosted comparison measures
live geometry and the active workloads. [Trace reductions](benchmarks/runtime-entry-7753669.json)

A same-build SwiftShader experiment held 15 scene-only module preloads
until HUD paint on cached returning visits. In six paired visits per CPU
rate, all 24 navigations showed the saved poster and reached final High
with cached geometry. At 1×, FCP changed +2 ms, the poster changed 0 ms,
and final live draw changed +17.25 ms by paired median. At 4× those changes
were −10 ms, −16 ms and +2.05 ms. One throttled saved image was 68 ms later.
The experiment uses synthetic scheduling in desktop Chromium. [Experiment summary](benchmarks/warm-preload-hud-7753669.json)

### Painting the saved console before the WebGL probe

A returning 3D visit schedules the synchronous WebGL probe one frame later
when the matching saved image has already been mounted at the usual probe
time. A cold visit, a cache miss and an occupied cartridge slot retain the
original probe schedule. In two local headless Chromium SwiftShader repeats
with 12 and 14 pairs, median time from saved image insertion to paint fell
4.55 ms in each repeat. Median paired first-visible time improved by 6 and
4 ms. The first live frame already had final geometry in all sampled warm
visits. Its time from image insertion changed −18 ms across six pairs and
+6.8 ms across eight pairs, against roughly 4.49 seconds to live 3D. Some
navigations were delayed before entry, so the image-to-paint interval
isolates the browser task affected by the change. A Chromium fixture also
verified pixel-identical saved-image reuse and suppressed the image after
seating a synthetic DS cartridge. [Startup tests](../tests/e2e/startup-poster.spec.ts)

The integrated `91f9c8b` build ran six alternating local headless Chromium
Metal pairs against `b990c3c` at 800 × 600, DPR 1, 25 Mbps and 30 ms RTT.
Cold first visible medians were 326 and 328 ms. Both returning medians were
114 ms and both FCP medians were 100 ms. The returning final model median
was 342.0 and 357.9 ms, a paired change of +4.77%. Each returning visit showed
its saved frame first. [Raw comparison](benchmarks/startup-metal-91f9c8b.json) · [Startup comparison script](../scripts/compare-startup.mjs)

A separate complete Metal observation on `91f9c8b` exercised the revised
cartridge setup before measuring three seconds each of drawing and gameplay.
The drawing sample recorded 181 real renders and 180 bottom LCD uploads.
Gameplay recorded 182 real renders and 166 uploads per LCD. Both callback
medians were 16.7 ms. The unthrottled synthetic core workload measured
89.16 fps. These are short observations on a headless desktop profile.

An integrated `a00738d` SwiftShader observation verified that the normal
runtime sampler starts in Auto Low and still primes explicit High for the
returning and active samples. It completed 20 actual drawing renders and
20 gameplay renders, with 20 bottom LCD uploads during drawing and 19
uploads per LCD during gameplay. This was one unpaired desktop observation.

The integrated preview-reuse build `12daf7a` completed the same runtime
probe. It used a stock poster and Low on the cold visit, a saved poster and
explicit High on the returning visit, and 20 actual renders in each active
workload. It recorded 20 bottom LCD uploads while drawing and 20 uploads
per LCD during gameplay. [Unpaired SwiftShader sample](benchmarks/runtime-swiftshader-12daf7a.json)

Six local headless SwiftShader startup pairs compared the pinned reference
`e58d1f6` with `d5e2aa5` at 800 × 600 and the hosted network settings. Every
return showed a saved poster first. Warm first-console medians were 118 and
120 ms, with individual paired differences from −8 to +8 ms. Cold first
console was 5,209 ms for the reference preview and 336 ms for the candidate's
stock poster. This macOS desktop run leaves the Linux gate open.
[Raw startup diagnosis](benchmarks/runtime-swiftshader-startup-d5e2aa5.json)

### Local release-candidate measurements

Six alternating desktop Chromium/Metal startup pairs compared `6636750` and
`88add82` at 1440 × 900. Median time to first console was 336 ms cold and
112 ms returning for both builds. The largest paired median regression among
the six measured startup timings was 2.08% in returning FCP.

A separate 800 × 600 run on the candidate measured 16.7 ms median frame
intervals at idle, during drawing and during gameplay. Drawing produced 182
renders and 181 touch-screen uploads. Gameplay produced 182 renders and 156
uploads for each screen. The homebrew emulator workload ran at 88.14 fps
unthrottled. These are desktop measurements. The paired Linux SwiftShader
workflow supplies hosted release evidence. [Raw samples](benchmarks/runtime-metal-88add82.json)

The next candidate at `2173be6` opens the DS Lite holder along the stylus's
full travel. Its simpler Lite body cut the default 3D first view by 28,243 B
Brotli and 31,960 B gzip. That route measured 2,087,636 B Brotli and 2,419,164 B
gzip after the change. The default Flat first view measured 121,878 B Brotli
and 142,800 B gzip with live reduced motion and short-viewport scrolling.
[Stylus fit evidence](HARDWARE.md#ds-lite-stylus) · [Compressed budgets and exceptions](benchmarks/download-baseline.json)

Six alternating wide Chromium/Metal startup pairs compared `0f144ac` and
`2173be6`. Median first console was 332 ms cold and 112 ms returning in the
candidate. The largest paired median increase was 3.13%, for the cold final
model. A separate desktop run measured 16.7 ms median intervals at idle,
while drawing and during gameplay, and 87.85 fps in the unthrottled homebrew
workload. [Raw desktop samples](benchmarks/runtime-metal-2173be6.json)

Six more wide Chromium/Metal pairs compared `d5e2aa5` and the landmark
build `f331d3e`. First console medians were 336 ms cold in both builds and
112 to 114 ms returning. The largest paired median increase was 1.79%.
An 800 × 600 run with the new trace recorded 182 draws in each active
workload, 181 touch-screen drawing uploads and 166 gameplay uploads on
each LCD. The gameplay median was 16.7 ms and the homebrew core measured
88.10 fps unthrottled. [Runtime profile](../scripts/runtime-profile.mjs)

Six alternating 800 × 600 desktop Chromium/Metal startup pairs compared
the `aa7a2d4` and `61b7a5b` Controls builds. Standalone cold first
console medians were 330 and 324 ms, with a −2 ms paired median change.
Both returning builds reached first paint at 98 ms and the saved console
image at 112 ms. The largest paired median timing increase was +1.30% for
the cold first live draw. Every returning visit showed its saved image
ahead of live geometry. [Raw comparison](benchmarks/startup-metal-61b7a5b.json)

The six-pair repeat for `0fff5ab` against `aa7a2d4` measured first console
at 330 ms cold and 114 ms returning in the candidate. Every returning visit
showed its saved console ahead of live geometry. Paired warm FCP and first
console changed +2 ms each. The largest increase was +2.08% for warm FCP.
[Raw comparison](benchmarks/startup-metal-0fff5ab.json)

Twelve local Chromium/Metal pairs compared `0fff5ab` with the combined
`68f094c` build. The first six measured a +6 ms paired median change for
returning FCP. The six confirmation pairs and the combined sample both
measured zero paired median change. Standalone returning first console
stayed at 112 ms and its paired median change was +2 ms. The candidate
reached first console at 328 ms cold. Every returning observation in
both builds showed its saved image before live geometry.
[Both measurement batches](benchmarks/startup-metal-68f094c.json)

Six further returning pairs isolated font packing at 4× CPU throttling
in desktop Chromium with SwiftShader. The cached entry-to-root interval
changed by +0.35 ms by paired median. First paint and saved image both
changed by +2 ms. All 12 observations used the matching saved image.
This records the startup effect separately from the measured transfer
savings. [Warm trace reduction](benchmarks/warm-entry-font-68f094c.json)

### Device erasure startup lease

The production preload acquires the shared device data lease while the entry module downloads. Both Flat View and 3D reuse it before mounting the console. An exclusive reset can finish before another console opens a private database.

Six alternating fresh-context pairs compared `b81dbc3` with `07420fb` at 800 × 600 in headless Chromium with ANGLE Metal on the M2 Pro. High graphics used 4× CPU throttling, 25 Mbps download, 30 ms added latency and disabled service workers. The result is a local desktop simulation for the lease change.

| Cold timing | Reference median | Candidate median | Median paired change |
| --- | ---: | ---: | ---: |
| First contentful paint | 334 ms | 340 ms | +1.79% |
| First visible console | 1,077 ms | 1,080 ms | +0.92% |
| First full-detail model | 1,114 ms | 1,113 ms | +0.49% |

[Raw pairs](benchmarks/device-erase-startup.json) · [Concurrent reset browser coverage](../tests/e2e/device-data.spec.ts)

### Returning 3D preload graph

Four `scripts/load-profile.mjs <url> --gpu --benchmark` runs per build on the M2 Pro measured a warm median of 244.95 ms, compared with 303.25 ms on `75832ed` and 244.30 ms on `963aff7`. One candidate run took 260.5 ms. Cold medians were 381.10 ms for the candidate and 373.85 ms for `75832ed`. Model switch medians stayed within a display frame of the current build. Drawing stayed at 60 fps and 241 renders, with 83 draw calls and 318,830 triangles per frame. [Raw measurements](benchmarks/warm-scene-graph-metal.json)

A separate trace placed the warm React Three Fiber request at 11.4 ms versus 65.7 ms on the current build. The HTML derives the preload roots from the scene loader's imports, and the build checks that each import emitted a preloadable chunk. The device lease still controls storage and mounting. In the trace the saved frame appeared at 64 ms and the live console at 216.4 ms.

The branded v1 candidate repeated four runs on the M2 Pro with Chromium 159,
ANGLE Metal and local Workers assets and sockets. The build included production
feedback and the analytics loader. Canonical-origin gates kept both telemetry
paths inactive during loopback. The returning median was **244.75 ms** and the
four samples ranged from 244.2 to 245.1 ms. The equivalent Workers baseline was
245.90 ms. Cold rose from 425.40 to 434.25 ms. First, repeated and prefetched
switch medians stayed within one 16.7 ms display frame of that baseline.
Drawing remained at 60.0 fps, 241 renders, 83 draw calls and 318,830 triangles
per frame. The drawing frame p95 was 16.7 ms versus 16.8 ms. These are
reference desktop measurements. [Raw results](benchmarks/dualscreen-release-metal.json)

After the desktop font fix, a fresh four-run check measured a 260.8 ms warm
median. The returning final scene now starts shader compilation as soon as
the scene commits, and the normal animation frame still positions the
camera before it can draw. The next four runs measured **245.8 ms** warm
(244.3–260.9 ms) and 426.45 ms cold, compared with 427.0 ms cold before.
First switches and revisits changed by less than 0.4 ms. The prefetched DSi
median moved from 65.3 to 82.95 ms, near the earlier Workers reference of
80.65 ms. Drawing held at 60 fps, 241 renders, 83 calls and 318,830 triangles.
The frame p95 was 16.7 ms versus 16.8 ms. [Matched runs](benchmarks/warm-shader-preparation-metal.json)

### High drawing workload

The drawing probe switched DS Lite to the original DS, entered private Room A and used the runtime gate’s touch/flush sequence at 800 × 600 and DPR 1. It waited 4.5 seconds after the switch and 1.5 seconds after joining. Chromium 159 on an Apple M2 Pro compared `e58d1f6` with `1e2f36e` on the same origin, with the service worker disabled.

| Instrumented ANGLE Metal result, two alternating pairs | Reference | Candidate |
| --- | ---: | ---: |
| Median animation-frame interval in each run | 16.7 ms | 16.7 ms |
| Draw calls per rendered frame | 73 | 73 |
| Triangles per rendered frame | 278,886 | 281,872 |
| Top LCD texture uploads over both strokes | 0 | 0 |
| Bottom LCD texture uploads / scene renders over both strokes | 363 / 364 | 362 / 363 |
| Shadow-map refreshes during the strokes | 0 | 0 |

The extra 2,986 triangles per draw correspond to the revised original DS scene. A changed bottom LCD generated one texture upload and one mipmap update. Both builds reused the cached key-light shadow, and every renderer submission targeted the main scene. JavaScript submission took 0.4–0.6 ms at the median. The Metal sample reached the 60 Hz display limit on both builds.

In a subsequent SwiftShader pair with zero measured CPU from other browsers, the candidate recorded 283.4 ms p50 and 300.1 ms p95. The reference recorded 300.0 ms p50 and 316.7 ms p95. Both drew 20 frames with 20 bottom-screen uploads, zero top-screen uploads, 73 draw calls per frame and no key-light shadow refresh. Render submission took 0.6 ms p50 on both. Each browser used about 10.4–10.7 CPU cores during the stroke. An earlier candidate sample taken with a second browser suite using about 4.4 cores measured 400.0 ms p50.

A controlled repeat kept the candidate, browser configuration and primary scene fixed. Its p50 was 283.4 ms alone, 383.3 ms while a second independent SwiftShader browser drew in an equivalent room, then 283.3 ms after closing the second browser. Each sample issued 73 draw calls and 281,872 triangles per frame. This reproduced a 35% CPU-contention slowdown. The earlier shared-host sample reached 883 ms, beyond the delay measured in this repeat. [Instrumented samples](benchmarks/drawing-1e2f36e.json).

The separate ten-pair shared-host gate for earlier candidate `f579dc7` reported a +0.11% median paired change for drawing relative to `e58d1f6`. The isolated measurements characterize this desktop renderer. Physical phone drawing latency remains unmeasured.

## Method

- **Initial load.** Each viewport starts in a fresh browser context. Navigation and Resource Timing provide the transfer sizes through the load event, including Chromium's estimated response-header overhead. The benchmark also records encoded and decoded JavaScript body sizes for the flat view and through the first 3D frame. The first-frame probe reads back the Three.js canvas inside the animation frame where pixels first differ from the clear colour. This includes readback time.
- **3D play view.** The benchmark powers on to the console menu, waits one second, and samples five seconds of animation-frame intervals. The mobile profile emulates a 390 × 844 CSS viewport at device scale factor 3 on the same Mac. Draw calls are unavailable through the production canvas and test hook.
- **Flat-view latency.** Ink timing starts at the browser's pointer event timestamp and ends when animation-frame polling sees the target pixel change on the logical bottom canvas. Message timing starts at `getNet().send()` and ends at the receiver's message callback in a second browser context. The 50 sends are spaced at least 1.7 seconds apart, within the six-per-10-second limit.
- **Server load.** Before Chromium starts, a fresh server handles 200 raw WebSockets across 13 sessions and 52 rooms. Each client sends a one-pixel message once per 10 seconds for 30 seconds. The script staggers the sends and measures the time until the last expected room delivery, including sender echo. It samples server RSS and CPU once per second. CPU is expressed as a percentage of one logical core.

## Results after the performance pass (2026-12-01)

Same machine and method as the baseline below (Apple M2 Pro, Node v26.11.0, Playwright Chromium). Changes: precompressed Brotli/gzip assets, the 3D scene and its textures loaded on demand, and the touched screen presented in the same frame as the pointer batch.

| Measure | Baseline | After |
| --- | ---: | ---: |
| Initial page transfer | 1,301,964 B | **93,821 B** (91,214 B JS, Brotli) |
| JS transferred through the first 3D frame | 1,298,032 B (uncompressed) | **328,294 B** (1,358,500 B decoded) |
| First 3D frame, Metal, 1280 × 800 | 2,393.7 ms | **1,418.3 ms** |
| First 3D frame, Metal, 390 × 844 | 329.1 ms | 594.9 ms |
| Frame time, Metal (both viewports) | 16.67 ms mean / 16.8 p95 | 16.67 ms mean / 16.7 p95 |
| Pointer move → ink, flat view (60 samples) | 47.25 ms median / 100.20 p95 | **31.70 ms median / 59.40 p95** |
| Browser message, loopback (50) | 0.50 / 1.60 ms | 0.45 / 1.80 ms |
| Server, 200 clients: RSS mean / CPU mean | 31.65 MiB / 0.56% | 31.69 MiB / 0.50% |
| Complete fanout (600 messages) | 0.41 / 2.07 ms | 0.33 / 1.18 ms |

Notes:
- The mobile first-frame time got slower in this run while desktop got faster; with a single run each, treat first-frame times as noisy (they include lazy chunk fetch and shader compilation).
- Pen-to-ink is measured by polling pixels in `requestAnimationFrame`, so the method itself cannot report much below one frame (≈16.7 ms); the remaining gap is frame alignment plus readback.
- SwiftShader (no GPU) still renders the 3D scene at roughly 150 ms per frame; flat view is the recommended fallback there.

## Baseline results


Measured on 2026-12-01 on an Apple M2 Pro Mac (12 logical CPUs, 16 GiB RAM, macOS 26.6.2 arm64) with Node v26.11.0 and Playwright 1.65.1's headless Chromium 159.0.8154.6. ANGLE reported Vulkan SwiftShader for software and the Apple M2 Pro Metal renderer for hardware. All four runs served the same `index-Czttujf4.js` bundle.

Each initial page transferred **1,301,964 bytes** (942 HTML, 1,298,032 JavaScript, 2,990 CSS, 0 other). The canvas backing sizes were 1280 × 800 and 780 × 1688. The app capped rendering DPR at 2 in the emulated mobile viewport.

| Backend | CSS viewport | DCL (ms) | Load (ms) | First 3D frame (ms) | Mean frame (ms) | p95 frame (ms) | Frames |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| SwiftShader | 1280 × 800 | 657.7 | 658.5 | 6453.6 | 223.32 | 433.30 | 25 |
| SwiftShader | 390 × 844 (emulated) | 98.0 | 98.0 | 5279.0 | 389.98 | 849.90 | 15 |
| Metal | 1280 × 800 | 72.0 | 72.2 | 2393.7 | 16.67 | 16.80 | 301 |
| Metal | 390 × 844 (emulated) | 71.3 | 71.3 | 329.1 | 16.67 | 16.70 | 301 |

| Latency | Samples | Median (ms) | p95 (ms) |
| --- | ---: | ---: | ---: |
| Pointer move to ink (flat view) | 60 | 47.25 | 100.20 |
| Browser message (loopback) | 50 | 0.50 | 1.60 |
| Complete server fanout (loopback) | 600 | 0.41 | 2.07 |

The server processed **600 sends and 2,328 deliveries** in 30.00 s. RSS was **21.82 MiB idle**, **31.65 MiB mean loaded**, and **34.79 MiB p95 loaded**. CPU averaged **0.56% of one core** and peaked at **1.06%** over one sampling interval.

| Bitmap fixture | Dimensions | RLE bytes | Base64 bytes | Send JSON bytes |
| --- | --- | ---: | ---: | ---: |
| Empty one-liner | 228 × 16 | 30 | 40 | 109 |
| Zigzag scribble | 228 × 64 | 768 | 1,024 | 1,093 |
| Dense two-colour checkerboard | 228 × 80 | 36,322 | 48,432 | 48,501 |
| Typed sample greeting | 228 × 16 | 568 | 760 | 829 |

JavaScript made up 99.7% of the initial transfer. Metal held roughly 60 fps at both sizes. SwiftShader struggled at both sizes and yielded only 15 frames in the mobile sample, so its p95 is sensitive to individual stalls. Ink had a wider tail than loopback delivery. The network and server figures describe this local workload with small messages and 3–4 clients per room.

## Production build after lazy loading and precompression

Measured directly from Vite 8.4.0 build artifacts on 2026-12-01. The before column comes from rebuilding the checked-in revision in a temporary directory. The after build includes concurrent console UI changes. Initial JavaScript counts the entry in `index.html` and its static imports. The earlier browser results above use a different build and include estimated HTTP header bytes.

| JavaScript build metric | Before | After |
| --- | ---: | ---: |
| Initial JavaScript, uncompressed | 1,345,977 B | 330,348 B |
| Initial JavaScript, Brotli | — | 91,214 B |
| Initial JavaScript, gzip | — | 105,344 B |
| All JavaScript chunks, uncompressed | 1,345,977 B | 1,358,500 B |
| All JavaScript chunks, Brotli | — | 328,294 B |
| All JavaScript chunks, gzip | — | 389,094 B |

The initial uncompressed chunk shrank by **75.5%**. Three.js, React Three Fiber, and the Stage load when 3D view mounts. Both compressed variants decompressed byte-for-byte to their original files for all seven emitted HTML, JavaScript, and CSS files.

The touch bridge presents after applying the coalesced samples in each pointer batch. The benchmark's document capture listener reads the original pixel before the bridge runs, then keeps the baseline's animation-frame polling method. The rerun built production successfully and stopped at `listen EPERM` on port 8920. The historical **47.25 ms median / 100.20 ms p95** remains the available browser measurement.

## Optimisation priorities

1. Benchmark a lower render DPR and cheaper shadows for software rendering. Profile screen uploads while drawing and test updating only the screen whose pixels changed. *Status:* the [graphics presets](#graphics-presets) cover software rendering. Each screen texture uploads only after that screen presents, at most once per rendered frame.
2. Compare RLE with a packed 4-bit palette representation for high-entropy drawings. The two-colour checkerboard exercises short runs, which inflate both the RLE and Base64 sizes. *Status:* deferred. Typical drawings encode to a few hundred bytes. A new message encoding also needs protocol negotiation, because offline-cached clients must still decode relayed messages.
3. Positions are now the largest part of each final mesh, for example about 480 KB of the DS Lite. Whole-word deltas for positions and indices saved under 3% in a December 2026 trial. Further savings need a topology-aware predictor or quantization, and quantization would change the rendered pixels.

## Touch and reconnect checkpoint (2026-12-03)

`node scripts/bench/run.mjs` on `c32fdaf`, Apple M2 Pro, Node 26, headless Chromium. The 390 × 844 viewport and software renderer runs are desktop simulations. The 200 WebSocket clients shared a loopback connection to one production Node process.

| Workload | Samples | Median | p95 |
| --- | ---: | ---: | ---: |
| Flat-view pointer move to ink | 60 | 31.40 ms | 51.20 ms |
| Browser-to-browser message delivery | 50 | 0.60 ms | 0.80 ms |
| Complete fanout across 52 rooms | 600 | 0.35 ms | 0.95 ms |

The server averaged 31.89 MiB RSS and 0.58% of one CPU core. Both Metal viewports measured 16.70 ms p95 frame intervals at idle. Software WebGL remained slow at 616.70 ms desktop and 766.60 ms at the emulated phone viewport. This sample characterises the touch and relay changes. Startup and software rendering still need the equivalent paired measurements tracked in [STATUS.md](STATUS.md).

### Public relay integration checkpoint

`node scripts/bench/run.mjs` on `d621fc4`, Apple M2 Pro, Node 22.23.5 and headless Chromium. The public route was gated off. The private relay carried synthetic drawings with 200 concurrent clients in 52 rooms on loopback.

| Workload | Samples | Median | p95 |
| --- | ---: | ---: | ---: |
| Flat-view pointer move to ink | 60 | 31.60 ms | 47.30 ms |
| Browser-to-browser message delivery | 50 | 0.60 ms | 1.90 ms |
| Complete fanout | 600 | 0.38 ms | 1.14 ms |

Relay CPU averaged 0.79% of one core, and RSS averaged 74.97 MiB under load from a 70.22 MiB idle baseline. Both Metal viewports measured 16.80 ms p95 frame intervals at idle. These are single-machine samples with a different Node major version from the touch checkpoint. Paired runtime CI and real-device checks remain open.

### First visit through Flat View

One fresh-context run per engine against the local `d621fc4` production build on an Apple M2 Pro. Starting at navigation with empty storage, the test switches to Flat View, powers on, completes the four-step setup, joins Room A and sends a drawing. It measures automated actions, including wait for the boot animation and the echo from the local relay. [Reproduce with Playwright](../tests/e2e/onboarding.spec.ts).

| Headless desktop engine | Power control visible in Flat View | First room joined | First drawing echoed |
| --- | ---: | ---: | ---: |
| Chromium with SwiftShader | 1.16 s | 8.07 s | 8.34 s |
| WebKit | 0.25 s | 5.49 s | 5.52 s |

### First visit through the default 3D view

Three fresh 1280 × 720 headless desktop contexts on the Apple M2 Pro opened
the bare `91f9c8b` URL with empty storage. Each used the visible Power control
and real LCD pointer input to complete setup, join private Room A, draw and
send. The relay connection opened after setup, and each received an echo with
the same drawing ID and bitmap, containing 32 or 33 ink pixels.

| Engine | First visible console | LCD ready | Room A joined | Drawing echoed |
| --- | ---: | ---: | ---: | ---: |
| Chromium with Metal | 112 ms | 355 ms | 4.78 s | 5.03 s |
| WebKit | 174 ms | 455 ms | 5.09 s | 5.19 s |
| Chromium with forced SwiftShader | 1.10 s | 7.16 s | 40.40 s | 44.91 s |

Chromium records poster Element Timing. WebKit estimates poster presentation
after image decoding and two animation frames. Boot and setup state waits
accounted for about 21 seconds of the SwiftShader gap, excluding Playwright
pointer actionability waits in those intervals. Each row is one local sample.
[Raw onboarding samples](benchmarks/onboarding-3d-91f9c8b.json)

## 3D perceived loading baseline

Measure the production build with `VITE_SCENE_HOOK=1` and `node scripts/load-profile.mjs <local-url> --gpu --perceived`. Each condition uses three independent profiles. The returning case primes the DS Lite, waits for its IndexedDB geometry, and navigates from a new tab in the same browser context. Both cases then switch to the original DS for the first time.

These are desktop simulations on an Apple M2 Pro MacBook Pro using Chromium 159, ANGLE Metal, a 1100 × 760 CSS viewport at DPR 1, and CDP CPU and network throttling with 30 ms RTT. Each cell gives median milliseconds as FCP / first console / final model / first switch response. FCP uses the browser paint entry. A poster uses Element Timing, and the live canvas uses the animation frame boundary after the corresponding scene render. Switch latency starts at the model picker's `change` event and measures the first frame that shows the selected model.

| CPU | Mbps | Fresh at `d877f2a` | Returning at `d877f2a` |
| ---: | ---: | ---: | ---: |
| 1× | 300 | 132 / 704 / 704 / 254 | 112 / 325 / 325 / 270 |
| 1× | 25 | 164 / 972 / 972 / 721 | 104 / 323 / 323 / 721 |
| 1× | 10 | 216 / 1211 / 1211 / 1487 | 112 / 325 / 325 / 1487 |
| 4× | 300 | 204 / 1062 / 1062 / 550 | 188 / 725 / 725 / 550 |
| 4× | 25 | 232 / 1557 / 1557 / 1016 | 192 / 730 / 730 / 1000 |
| 4× | 10 | 288 / 2229 / 2229 / 1761 | 188 / 748 / 748 / 1784 |
| 6× | 300 | 272 / 1297 / 1297 / 771 | 360 / 1412 / 1412 / 785 |
| 6× | 25 | 300 / 1850 / 1850 / 1215 | 264 / 1410 / 1410 / 1268 |
| 6× | 10 | 352 / 2932 / 2932 / 1987 | 264 / 1013 / 1013 / 2000 |

Two independent HEAD runs of `model-views.mjs` with a frozen clock and shared camera file yielded 72 pixel-identical views across the four models. The HEAD scene fingerprint SHA-256 is `68d0eed25d4776a238b127a7c55b4d77bbb33eec8e89a42ab70baefab7299e2e` in Chromium with SwiftShader.

### Powered-off startup posters

The paired run repeated HEAD with the same 750 ms dwell after the returning profile's first visit. This gives the local WebP encoding and storage write time to finish. All 27 fresh samples showed a stock poster first. All 27 returning samples showed the saved frame first.

| CPU | Mbps | HEAD fresh | Posters fresh | HEAD returning | Posters returning |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 1× | 300 | 136 / 709 / 709 / 253 | 132 / 196 / 722 / 268 | 100 / 343 / 343 / 270 | 100 / 128 / 340 / 269 |
| 1× | 25 | 164 / 978 / 978 / 721 | 164 / 280 / 986 / 720 | 100 / 326 / 326 / 721 | 104 / 132 / 326 / 719 |
| 1× | 10 | 220 / 1210 / 1210 / 1488 | 224 / 488 / 1210 / 1486 | 104 / 345 / 345 / 1504 | 104 / 132 / 344 / 1502 |
| 4× | 300 | 208 / 1078 / 1078 / 566 | 208 / 432 / 1096 / 558 | 196 / 746 / 746 / 551 | 200 / 396 / 942 / 560 |
| 4× | 25 | 236 / 1562 / 1562 / 999 | 244 / 372 / 1596 / 1008 | 196 / 745 / 745 / 1000 | 196 / 396 / 926 / 1026 |
| 4× | 10 | 300 / 2262 / 2262 / 1771 | 292 / 520 / 2248 / 1764 | 200 / 731 / 731 / 1766 | 196 / 316 / 730 / 1776 |
| 6× | 300 | 272 / 1298 / 1298 / 774 | 276 / 620 / 1331 / 790 | 268 / 1414 / 1414 / 797 | 372 / 560 / 1310 / 825 |
| 6× | 25 | 300 / 1830 / 1830 / 1214 | 300 / 524 / 1861 / 1217 | 372 / 1432 / 1432 / 1258 | 368 / 588 / 1315 / 1250 |
| 6× | 10 | 356 / 2949 / 2949 / 1984 | 356 / 552 / 2958 / 1995 | 372 / 1430 / 1430 / 2028 | 376 / 572 / 1314 / 2040 |

At 4× CPU the returning final-model time rose by 196 ms at 300 Mbps and 181 ms at 25 Mbps. The poster still appeared 350 and 349 ms earlier at those two settings. See [physical-device checks](DEVICE_CHECKLIST.md) for the corresponding phone checks.

To regenerate the stock assets, serve a `VITE_SCENE_HOOK=1` production build and run `node scripts/console-posters.mjs <local-url> --gpu` with Playwright Chromium and WebKit installed. The generator records the exact HUD insets with each artboard. The regular build packages these locally generated WebPs.

The DualScreen Space footer and model labels changed three 390 × 635 WebKit artboards. Those views now use a 138 px top inset, and the Camera model retains its 145 px inset. The other 30 captured WebPs matched their committed bytes. The retained variants for other browser layouts stay available. These are desktop WebKit and Chromium captures. [Poster manifest](../client/src/hardware/consolePosters.json)

On the hosted Linux runner, the wide private-session test found that neither engine selected a stock frame when native control or font metrics changed the HUD edges. At 1,400 px and wider the line boxes, select height and chip padding now keep the wide framing stable. Chromium and macOS WebKit decoded the same 1,440 × 900 stock frame with their default fonts and an Arial fallback. The WebKit High live model moved about 2 px at its upper edge after the inset adjustment. The lower edge stayed at 872.1 px, and the stock LCD masks overlapped the live masks by 99.96% on both screens. [Font and decode assertions](../tests/e2e/startup-preload.spec.ts)

### Compact landscape startup frames

The longer model names made the wide HUD wrap from 44 px to 82 px with some Linux system and fallback fonts. At widths from 1400 px, the invite strip shows its lock, code and button, and exposes the private-session label to assistive technology. This leaves more room for the console labels and preserves the authored 44 px inset. All six system and fallback font cases, the short 3D viewport and the long-code layout passed locally in Chromium and WebKit. The hosted workflow checks each engine in its own required job. [Hosted reproduction](https://github.com/danielbuva/dualscreen-space/actions/runs/47327893531) · [Poster tests](../tests/e2e/startup-preload.spec.ts)

A cold 800 × 600 window previously waited for the 3D renderer because the stock asset selector required an exact viewport size. A returning window waited for the cartridge library, layout measurement and saved-frame lookup in sequence. The client now reads the last saved frame while loading the app, measures framing while the library loads and reveals an image only after the library confirms an empty shelf. The image request has high priority.

Two new stock sizes cover compact landscape and 720p windows. Existing stock sizes can also serve narrower windows. The capture tool evaluates the production camera solver at each smaller width and records where camera position or target first changes. At runtime the saved hardware, selected appearance, canvas height, observed HUD insets and whole-pixel centre alignment must match. A half-pixel crop or a changed camera uses the existing live/saved-frame path. Only the selected image is requested. The 16 new Chromium/WebKit captures are 9,974–19,464 bytes each.

The live play camera and stock image now share the same inset calculation. Exact matches win. On desktop, the camera can add up to four CSS pixels of combined padding to match an existing image, provided the authored edges still clear the rendered controls. Extra rows, unsupported crops and changed mobile insets still use the live or saved frame. Chromium and desktop WebKit decoded the 800 × 600 and 1280 × 720 stock frames with both native and Arial fallback fonts. [Compact browser assertions](../tests/e2e/startup-poster.spec.ts)

An 800 × 600 High DS Lite render and a centred crop of its 860 × 600 counterpart had exactly the same camera position and target on both engines. The mean absolute channel difference across 480,000 pixels was below 0.001 on the 0–255 scale. Chromium had 13 pixels differing by more than four levels and WebKit had 12. These comparisons used raw render buffers before WebP encoding. Both captures used the production High model, materials and play camera.

Ten alternating local Chromium/SwiftShader pairs used the pinned release reference `e58d1f6`, an 800 × 600 viewport, 25 Mbps and 30 ms RTT. Every candidate cold visit painted a stock image and every warm visit painted its saved image. The table gives median milliseconds for each revision. The paired first-console change was −93.57% cold and 0.00% warm. Zero cold and two warm pairs exceeded the 5% first-console limit. Each of the six startup metrics stayed inside its median paired budget. The earlier hosted Linux artifact compared `1d76216` with the same pin. The new local results are macOS software-renderer measurements. [Raw paired samples and build hashes](benchmarks/startup-landscape.json).

| Navigation | FCP · reference / candidate | First console · reference / candidate | Final model · reference / candidate |
| --- | ---: | ---: | ---: |
| Cold | 276 / 270 | 5,239.4 / 336 | 6,663.3 / 6,672.2 |
| Warm | 108 / 108 | 120 / 120 | 4,965.2 / 4,970.9 |

Three separate alternating pairs used the Apple M2 Pro’s Metal GPU and the immediate unmodified `8978f90` source as the reference. Median cold first console went from 609.5 to 332 ms. Median warm first console went from 116 to 112 ms. Cold final model was 826.2 / 826.9 ms and warm final was 343.9 / 340.9 ms. These three desktop GPU samples describe the observed transition. Hosted release acceptance uses the independent full runtime workflow.

The integrated `3a42cba` candidate repeated the startup check in five alternating Metal pairs against `30c77d8`. At 800 × 600, cold first console was 605 → 328 ms with a median paired change of −45.72%. Returning first console was 112 ms on both revisions. The cold and returning final-model changes were +0.21% and +0.53%. [Raw integrated pairs](benchmarks/startup-integrated-3a42cba.json)

To reproduce the startup-only diagnostic, serve diagnostic production builds of the two revisions at separate local URLs. The release workflow continues to exercise the complete runtime workload. A physical iOS or Android owner still needs to measure startup and the transition into touch input on the device.

```sh
VITE_SCENE_HOOK=1 npm run build
node scripts/compare-startup.mjs http://127.0.0.1:9024 http://127.0.0.1:9005 --pairs 10 --out /tmp/startup-pairs.json
```

### Lightweight body previews

The build simplifies each model’s preview triangles with their normals, material boundaries and UV seams. The original DS and DS Lite represent the speaker bores as flat insets using their original dark material. Both live LCDs and all shell materials come from the same components as High.

| Preview download, Brotli bytes | Before | After |
| --- | ---: | ---: |
| DS Lite | 485,778 | 63,546 |
| Original DS | 704,592 | 61,702 |
| DSi | 274,711 | 45,788 |
| DSi XL | 289,901 | 51,072 |

Introducing the smaller previews preserved all four High mesh file SHA-256 digests. At 1100 × 760, the four fixed-camera High front views also matched the previous release’s captures pixel for pixel on desktop Chromium with Metal. The comparison uses a frozen clock and the same camera for each pair. [Preview and High renders in table order](media/console-preview-comparison.webp).

In a separate held-download check on desktop Chromium and WebKit, the original DS progressed directly from a rendered preview to a rendered final model. The PictureChat app, joined room, lid object and both live LCD textures persisted across the swap.

In the earlier 275–705 kB preview build, with one sample per cell of the desktop matrix, the original DS preview appeared before the full model in 8 of 18 switches. The first live startup frame was the final model in all 18 samples. At 6× CPU and 10 Mbps, the fresh original DS switch showed its first change in 1,897 ms versus 1,991 ms in the preceding build. The final DS Lite took 3,252 ms versus 2,945 ms in that cell. Both browser engines preserved the live PictureChat room and the same two LCD textures across a held one-frame geometry swap.

### Lossless compression of the High models

Each final mesh stores repeating float components in per-axis dictionaries when the table and its indices compress better than the original array. The worker restores the original 32-bit words before uploading geometry. The build checks the entire decoded model against its procedural source, byte for byte, and precompresses the final download at Brotli quality 10.

| Final download, Brotli bytes | Before | After | Reduction |
| --- | ---: | ---: | ---: |
| DS Lite | 2,032,796 | 1,627,796 | 19.9% |
| Original DS | 1,552,487 | 1,275,031 | 17.9% |
| DSi | 541,256 | 418,057 | 22.8% |
| DSi XL | 1,071,879 | 711,172 | 33.7% |

All four decompressed models reproduced the preceding build’s complete geometry bytes. On desktop Chromium with Metal the four frozen-clock front views also reproduced every pixel. The baked and procedural worker checks passed for all four models on Chromium and WebKit.

### Predicted attributes in the High models

Each final mesh now also stores normals, texture coordinates and triangle
indices against predictions that the geometry worker recomputes exactly.

- **Normals.** Area-weighted face normals use the same float32 steps as
  three.js `computeVertexNormals`, so they reproduce its output bit for bit.
  A geometry can add a per-vertex mask of exact matches, 32-bit differences
  from the face prediction, or a z component predicted from unit length with
  its sign bit kept.
- **Texture coordinates.** Each component is a least-squares linear map of
  one position axis. The file stores 32-bit differences from the float32
  prediction.
- **Indices.** Each index is the next unused vertex, a corner of the previous
  triangle, or a zigzag offset from the next unused vertex.

The build chooses the smallest form for each geometry. It keeps that form
only when the saved bytes would take longer to arrive on a 25 Mbps link than
the measured cold decode time. Geometries with non-finite values keep their
original arrays. The build still compares the complete decoded model with its
procedural source, byte for byte.

| Final download, Brotli bytes | Before | After | Reduction |
| --- | ---: | ---: | ---: |
| DS Lite | 1,502,374 | 1,222,282 | 18.6% |
| Original DS | 1,219,648 | 980,157 | 19.6% |
| DSi | 413,423 | 241,056 | 41.7% |
| DSi XL | 731,816 | 391,404 | 46.5% |

Together the four final meshes are 1,032,362 B smaller. The gzip variants
fall by 22.2–44.0%. The lightweight previews now use Brotli quality 11
instead of 6, which saves another 5.8–7.1%. For example, the DS Lite preview
goes from 57,955 to 54,552 B. Cold 3D first views fall by 14.0–27.9% in
Brotli. The decoder adds 1,259 B Brotli to the geometry worker.

The baked worker check now also requires the decoded baked geometry to match
the browser's own procedural build. All four models passed in Chromium 159
and WebKit 27.2. Eight frozen-clock Metal renders of the front and underside
of each model matched the previous build's PNG files byte for byte.

Six alternating pairs per engine measured the worker cost on loopback, where
the transfer is free. The median DS Lite preparation went from 37 to 47.5 ms
in Chromium and from 30.5 to 43 ms in WebKit. The DSi XL changed by 1 ms in
Chromium and by 5.5 ms in WebKit. No sample had a main-thread long task.
Returning visits read decoded shapes from IndexedDB and skip this decode.

Paired fresh starts compared the DS Lite in the High preset with 30 ms RTT
and Metal. The final-model median changed by −1 to 0 ms at 1× CPU, −15 to
0 ms at 4× CPU and −76 to +6.5 ms at 6× CPU across 300, 25 and 10 Mbps.
On this desktop the procedural build often wins the startup race on slower
links, so the smaller download mainly saves transfer.
[Measurements](benchmarks/mesh-prediction-7cb4a43.json)

### Geometry worker

The fetch, binary unpacking and heavy procedural fallback run in a dedicated worker. The renderer assembles the returned attributes into Three.js buffers. The procedural and baked worker output matched the main-thread bytes for all four models in Chromium 159 and Playwright WebKit 27.2. The isolated preparation check measured zero Chromium long tasks. WebKit exposes frame timestamps for this check, and its longest sampled interval was 19 ms.

In the 6× CPU / 10 Mbps single desktop sample, fresh DS Lite final-model latency went from 3,252 to 2,098 ms. Overlapping main-thread long tasks fell from 2,238 to 875 ms. The remaining app and rendering work still contributes to that number.

### Switch preparation

A picker gesture warms the next native option and starts the other code imports. The arrow-up key hints in the preceding direction. Idle network prefetch covers code when the browser reports a suitable connection, while the existing idle storage prefetch reads local geometry. After a cache miss, a fast transfer gets a short head start. A slow or stalled transfer starts procedural work, and the first valid worker result wins.

At 1× CPU and 10 Mbps, the fresh switch first showed the original DS at 553 ms and reached final geometry in 553 ms from procedural work. The previous build first showed it at 1,369 ms and reached final at 1,919 ms. A separate 300 Mbps run measured 263 ms to final with a direct selection and 188 ms following 650 ms of hover. That cold switch still spends time compiling the model's first shader programs.

### Final before and after

The final comparison ran HEAD and the completed build with three samples per condition. The returning profile primes its local geometry, gives any poster write 750 ms to finish and persists the 3D view before opening a new tab. In each cell the numbers are FCP / first console / final model / first switch response in milliseconds.

| CPU | Mbps | Fresh HEAD | Fresh final | Returning HEAD | Returning final |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 1× | 300 | 128 / 704 / 704 / 254 | 144 / 232 / 692 / 253 | 100 / 339 / 339 / 271 | 112 / 148 / 325 / 252 |
| 1× | 25 | 164 / 971 / 971 / 721 | 168 / 300 / 822 / 520 | 100 / 342 / 342 / 720 | 112 / 144 / 324 / 636 |
| 1× | 10 | 216 / 1190 / 1190 / 1487 | 220 / 520 / 1308 / 552 | 104 / 327 / 327 / 1486 | 116 / 148 / 327 / 770 |
| 4× | 300 | 204 / 1060 / 1060 / 549 | 212 / 364 / 1092 / 576 | 196 / 731 / 731 / 533 | 260 / 316 / 746 / 541 |
| 4× | 25 | 236 / 1558 / 1558 / 983 | 240 / 352 / 1280 / 796 | 192 / 728 / 728 / 982 | 260 / 316 / 744 / 895 |
| 4× | 10 | 296 / 2211 / 2211 / 1756 | 292 / 588 / 1825 / 817 | 196 / 725 / 725 / 1748 | 256 / 316 / 728 / 1027 |
| 6× | 300 | 272 / 1282 / 1282 / 753 | 272 / 484 / 1375 / 785 | 268 / 1412 / 1412 / 802 | 352 / 436 / 1429 / 764 |
| 6× | 25 | 296 / 1830 / 1830 / 1194 | 304 / 520 / 1615 / 1005 | 364 / 1414 / 1414 / 1255 | 356 / 440 / 1449 / 1132 |
| 6× | 10 | 352 / 2931 / 2931 / 1992 | 356 / 556 / 2077 / 1029 | 264 / 1414 / 1414 / 2029 | 360 / 436 / 1446 / 1224 |

All 27 fresh samples displayed a stock poster first, and all 27 returning samples displayed their saved frame first. The lightweight model was the first live frame in three fresh samples. In the 6× CPU / 10 Mbps fresh case, overlapping startup long-task time went from 2,199 to 944 ms. In the three 4× returning cases, FCP increased by 60–68 ms and the console appeared 409–415 ms earlier. Ready-model revisits took 28–44 ms in a separate 1× desktop run. First-time shader compilation still delays cold switches.

The production index preloads the saved 3D Stage, model and dependencies. It starts the selected geometry with an early same-origin fetch at the worker's usual low priority. The page hands that response to the worker for decoding. With transferable streams the worker consumes the response directly. Other browsers transfer the response bytes. The index skips the geometry request when the current digest is already indicated in local storage. A saved flat view starts no 3D preloads.

In the Chromium 300 Mbps / 30 ms RTT desktop trace with saved 3D settings and an empty geometry cache, the index transferred from 49 to 103 ms after navigation. Stage, Three.js, DS Lite and the meshbin started at 57, 58, 58 and 59 ms. The loopback server saw one meshbin request and the loader used baked geometry in both Chromium and desktop WebKit. Both flat-view traces showed no 3D preloads or meshbin requests. Desktop WebKit duplicated the earlier link-preload implementation, so the early fetch now hands off the original response explicitly.

### Paint scheduling on cached returns

The head still fetches the chosen code in parallel. When the selected
model's shapes are cached, the app waits for a paint opportunity before
creating a WebGL context and evaluating the 3D modules. Poster lookup starts
independently of the renderer. The app mounts the prepared scene directly
after its code and shapes are ready, avoiding a Suspense retry delay on the
live canvas. First visits still start scene preparation from the entry.

The first WebGL context call took 7–12 ms. Deferring only that probe produced
inconsistent FCP results. Starting the warm 3D work after the initial render
and taking the poster lookup off that path brought FCP within one 16.7 ms
frame of the earlier 4× CPU reference in all three network conditions.

The paired desktop simulation alternated production builds after the
preload and poster changes in `0b4ba3e`. Three returning profiles per cell
loaded on Chromium 159 with ANGLE Metal on an M2 Pro, 4× CPU slowdown,
30 ms RTT, and a 1100 × 760 viewport at DPR 1. Each profile primed its DS Lite
geometry and powered-off poster. The median timings below are in ms.

| Mbps | FCP before → after | Poster before → after | Final model before → after | Original DS switch before → after |
| ---: | ---: | ---: | ---: | ---: |
| 300 | 272 → 204 | 336 → 296 | 1164 → 812 | 594 → 576 |
| 25 | 256 → 200 | 316 → 292 | 778 → 807 | 906 → 920 |
| 10 | 216 → 200 | 320 → 284 | 764 → 780 | 1062 → 1039 |

All nine new-build return samples used IndexedDB geometry. The control used
IndexedDB in four of nine, with baked responses after the storage wait in
the remaining cases. Eight final-model PNGs across the four models (open
plan and closed underside, frozen clock, shared camera file) matched byte
for byte. Phone coverage remains in [DEVICE_CHECKLIST.md](DEVICE_CHECKLIST.md).

To rerun the returning-visit slice, serve a production build made with
`VITE_SCENE_HOOK=1` and run:

```sh
node scripts/load-profile.mjs http://localhost:8798/ --gpu --perceived --cpu=4 --profile=returning
```

## Graphics presets

The Graphics button opens the local preset and Advanced controls. High uses the original final meshes, cached 2048-pixel key-light shadow, 256-pixel reflection environment and authored texture filtering. Medium uses final meshes, contact shadows, a 128-pixel reflection environment and a 1.5× pixel ratio limit. Low uses the simplified bodies, a 64-pixel reflection environment, no shadows, a 1× pixel ratio limit and a 30 fps draw cap. The cord solver uses nine, six or three constraint passes respectively. All modes continue polling input and advancing the virtual console at the display cadence.

Auto initially chooses Low for data saver or at most 2 GiB of reported device memory and Medium for at most 4 GiB. On 3D startup, the post-poster WebGL capability check also selects Low for an identified SwiftShader, llvmpipe, softpipe, lavapipe or Microsoft software renderer. For other adapters it looks up the GPU locally using the matching bundled detect-gpu vendor table. A recognized tier can lower the ceiling. Masked or unknown devices retain the initial ceiling. Six consecutive slow seconds of active frames can drop one level. Twenty consecutive fast seconds can raise one level within the ceiling. Changes are spaced at least 30 seconds apart. Advanced overrides survive adaptive changes. Selecting another preset resets its overrides. Antialiasing is a WebGL context attribute and takes effect on the next entry into 3D view.

Two fresh 1280 × 720 Chromium sessions per build on an Apple M2 Pro used ANGLE SwiftShader, empty storage and a local relay. On `65d8125`, the first drawing echo took 43.55–43.92 s with final detail. With software recognition it took 12.89–13.24 s with Low detail. The stock poster appeared at 1.09–1.13 s across all four runs. The first boot-notice touch moved from 25.65–25.66 s after navigation to 8.00–8.08 s. One accelerated Metal comparison retained final detail on both builds and measured 5.07 s and 5.01 s to the echo. Five frozen explicit-High views matched pixel for pixel. The index still requests the default final mesh before the capability check, and a separate cold SwiftShader trace saw two requests for the preview URL. Once settled, Low rendered zero frames over a 1.2 s idle interval. These timings cover desktop Chromium. [Raw comparison](benchmarks/onboarding-auto-20c54fc.json) · [Software renderer policy tests](../tests/unit/graphics-policy.test.ts) · [Chromium Auto controls test](../tests/e2e/graphics.spec.ts)

A cold SwiftShader trace found that the High startup worker could finish
decoding the same Lite preview the Low path was about to request. The
startup loader now shares that completed result with Low while the same
model is selected. The matched local trace recorded one completed preview
decode in place of two. Explicit High still reached final on SwiftShader
and Metal. A forced preview failure and a workerless Low profile both
loaded through the normal fallback. Bytes transferred by the earlier second
request remain unverified. [Worker trace](benchmarks/software-preview-reuse-12daf7a.json)

The normal `d906680` build also completed an unseeded offline run in
desktop Chromium with SwiftShader. The service worker cached all 23 selected
Low resources and the DS Lite preview was its sole mesh. The cold High
request came from the document and was served by the origin. After the relay
stopped, two offline reloads restored the Low shell and preview from the
worker, including one after clearing the browser HTTP cache. Real Power and
LCD pointers reached setup. The trace observed only loopback requests and
zero WebSocket connections. [Offline Auto trace](benchmarks/offline-auto-low-d906680.json)

The capability check now cancels the final mesh fetch if Auto resolves to
Low while the request still belongs to the inline preload. An early startup
request remains available for explicit final detail and for loaders that
already took ownership. A paired desktop SwiftShader test used normal
builds at 4 Mbps and 60 ms RTT and held the loader until the capability check
in both arms. The original request received 1,600,547 encoded body bytes.
The candidate canceled at 58,754 bytes and completed one Low preview decode.
An independent trial canceled at 67,754 bytes. Explicit final detail kept
the request available for the normal loader. [Paired request trace](benchmarks/startup-cancel-high-b33774a.json)

An unseeded test with the candidate's normal loader also saw Chromium and
the origin abort the cold High transfer. The worker cache still contained
all 23 selected Low files and only the preview mesh. After the origin stopped
and the HTTP cache was cleared, real Power and LCD input reached setup from
the restored Low console. [Candidate offline trace](benchmarks/offline-auto-low-b33774a.json)

Six local Chromium Metal pairs compared accelerated startup on `d906680`
and `b33774a`. First visible console medians were 330 and 328 ms cold and
112 ms on both returning profiles. The largest paired timing increase was
2.08% for returning FCP, and returning final geometry changed +0.35%.
Both revisions used the 800 × 600 desktop profile, 25 Mbps and 30 ms RTT.
[Raw Metal comparison](benchmarks/startup-metal-b33774a.json)

On `779adf0`, Auto can also cancel the pending final task after its worker
has adopted the early HTML response. In a controlled SwiftShader trace,
`ad412ee` decoded a 5,669,584 B stream and transferred 6,559,742 B of expanded
shape buffers after the capability check had already chosen Low. Two
candidate runs reached Low with a single 142,325 B preview reply and no
final or procedural worker reply during startup. Separate trials switched
to High and Medium afterwards, used an explicit final override, and reused
an already decoded preview. An injected HTTP 503 on accelerated Auto still
reached a final model through its ordinary procedural fallback. [Worker traces](benchmarks/startup-adopted-779adf0.json) · [Chromium regression](../tests/e2e/startup-preload.spec.ts)

The ordinary `c531ae4` package also reopened offline in Chromium with
SwiftShader. The controlled cold test handed the High stream to the real
worker and held its end open. The worker processed 2 MiB before termination
and returned no expanded shapes. The HTTP transfer completed in that run.
CacheStorage retained all 23 selected Low resources and only the preview
mesh. After stopping the origin, clearing the HTTP cache and closing the tab,
a new tab reopened directly to Low. Real Power and lower-screen input reached
setup. [Offline reopen trace](benchmarks/offline-auto-low-c531ae4.json)

Six paired desktop Chromium Metal runs used matching served CSP headers,
800 × 600, 25 Mbps and 30 ms RTT. The median first visible console changed
from 330 to 328 ms cold and from 112 to 114 ms returning. All paired timing
changes stayed within 5%. The largest increase was 3.57% for the returning
console image. [Metal comparison](benchmarks/startup-metal-779adf0.json)

### Throttled desktop comparison, 2026-12-03

Three cold, isolated Chromium contexts per preset ran on an Apple M2 Pro using ANGLE Metal. Each used a 1100 × 760 CSS viewport at device scale factor 2, 4× CPU slowdown, 20 Mbps down, 5 Mbps up and 30 ms latency. The order rotated each round. Service workers were disabled for these cold samples. Each context opened the DS Lite, entered PictureChat and drew for four seconds after a settling and idle period. Values are medians. The usable time is measured at the first poll after the selected persistent detail renders. RAF p95 measures browser animation callbacks. Draws/s measures actual WebGL scene draws. Heap is Chromium’s coarse post-drawing JS estimate.

| Preset | Usable, ms | Actual DPR | Idle draws/s | Drawing draws/s | Drawing RAF p95, ms | Triangles/draw | JS heap, MB |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Auto (High on this machine) | 1,292 | 2 | 1.99 | 60.0 | 16.8 | 323,184 | 23.1 |
| High | 1,344 | 2 | 1.99 | 60.0 | 16.7 | 323,184 | 23.1 |
| Medium | 1,411 | 1.5 | 1.99 | 60.0 | 16.7 | 323,182 | 24.5 |
| Low | 1,154 | 1 | 1.99 | 30.1 | 16.7 | 70,508 | 21.7 |

Reproduce with a production build using `VITE_SCENE_HOOK=1`, then run `node scripts/graphics-benchmark.mjs http://localhost:9000 3`. High matched every RGB pixel in the frozen-clock Metal front and underside views of all four models from the retained-model baseline. The same fixed cameras rendered each persistent Low front view. Use `scripts/model-views.mjs --preset high|medium|low|auto` with `--freeze-clock --camera-file` to repeat. The headless Chromium and WebKit checks cover Low cold startup, offline reload with its saved override, and preset switching on a powered console. Physical iOS Safari and Android Chrome performance remains unverified.

The same 12-sample desktop simulation was repeated on `b990c3c` after the
DS Lite holder changes. Auto selected final detail at DPR 2 in all three
profiles. The Low preset used real Low geometry at DPR 1 and its 30 fps cap.

| Preset | Usable, ms | Actual DPR | Drawing draws/s | Drawing RAF p95, ms | Triangles/draw | JS heap, MB |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Auto | 1,225 | 2 | 60.0 | 16.7 | 318,830 | 24.5 |
| High | 1,257 | 2 | 60.0 | 16.7 | 318,830 | 23.1 |
| Medium | 1,181 | 1.5 | 60.0 | 16.8 | 318,828 | 24.5 |
| Low | 1,075 | 1 | 30.1 | 16.7 | 70,312 | 21.7 |

[Raw preset measurements](benchmarks/graphics-presets-b990c3c.json)

### Service worker repeat visits

Build with `VITE_SCENE_HOOK=1 npm run build`, start with `npm start`, and run
`node scripts/pwa-benchmark.mjs http://localhost:8787/`. The harness primes
three independent profiles per arm and alternates worker-enabled and
worker-blocked runs on the same build. Both arms keep their HTTP cache and saved
DS Lite geometry. The worker-enabled arm also waits for the selected geometry
in Cache Storage. The second tab uses 4× CPU throttling, 25 Mbps and 30 ms RTT.

Desktop simulation on Chromium 159 and Apple M2 Pro Metal, 1100 × 760 CSS pixels
at DPR 1. Times are medians with the observed ranges in parentheses.

| Measure | Worker blocked | Worker enabled |
| --- | ---: | ---: |
| First contentful paint | 272 ms (224–284) | 192 ms (188–260) |
| First final DS Lite frame | 1215 ms (780–1232) | 1175 ms (1142–1208) |
| HTML transfer on repeat navigation | 1586 B | 0 B |

The worker served all three enabled navigations. The wide final-frame range
shows how much shader and rendering time still varies on this sample. The
normal build's worker measured 3776 B Brotli, and the manifest and icons
totaled 9456 B raw. Registration starts after the first usable console view.
Chromium and WebKit offline reloads are covered by `tests/e2e/offline.spec.ts`
and `tests/e2e/game.spec.ts`. Physical installation and offline checks are
pending in [the device checklist](DEVICE_CHECKLIST.md).

### Saved console configurations

The configuration panel is fetched on opening **Accessories → Saved consoles**. Its JavaScript and CSS total 3,044 B Brotli or 3,500 B gzip. Against `1bee75e` on Node 22, the flat first view changed by +36 B Brotli / +202 B gzip and the default 3D DS Lite view by −105 B / +205 B. Both totals include the existing shell and shared dependencies.

Five alternating cold desktop Chromium/Metal pairs after one warmup pair used a 1100 × 760 viewport, 4× CPU slowdown, 30 ms latency and 20 Mbps download. Median first contentful paint was 376 ms before and 368 ms after. Median first live console was 1,165 ms before and 1,147 ms after. None requested the configuration panel on startup. These local timings are descriptive desktop simulations.

### Console photography

Opening **Accessories → Photograph console** loads 7,313 B Brotli or 8,201 B gzip of optional JavaScript and CSS. Relative to `d621fc4` on Node 22, the flat first view increased by 79 B Brotli / 145 B gzip. The default DS Lite 3D first view increased by 263 B / 340 B. The desktop Chromium and WebKit capture tests recorded no photo-panel request on startup.

The studio uses the existing WebGL renderer and original console geometry. It redraws its preview when the composition changes, with the long edge capped at 960 pixels. Capturing renders the selected dimensions separately, up to 1920 × 1080 or 1080 × 1920. [Capture implementation](../client/src/photography/studio.ts), [browser tests](../tests/e2e/photography.spec.ts).

### Shell design

Opening **Accessories → Design shell** adds 2,649 B Brotli or 3,038 B gzip of editor JavaScript and CSS to a loaded 3D view. The editor and its stylesheet stay off the initial request path. Compared with `12476f8` on Node 22, the flat first view increased by 472 B Brotli / 504 B gzip and default DS Lite 3D by 973 B / 898 B. All eight production meshes and 24 stock posters matched byte for byte.

A Chromium/Metal comparison used a 900 × 700 viewport, High detail, reduced motion and the same camera. Both the factory DS Lite and a v4 profile with two stickers matched the baseline pixel for pixel in the 3D scene and the 800 × 600 photo export. The scene comparison hid the pulsing power hint. The editor test uses a 390 × 844 touch viewport in Chromium and WebKit. [Mobile workflow](../tests/e2e/shell-design.spec.ts), [editor and closed lid](media/shell-design.webp).

### Controller page controls

On Node 22 the production Flat first view measured 120,335 B Brotli and 141,067 B gzip, up 17 B and 214 B from `1d88f24`. Connecting a gamepad loads another 2,349 B Brotli or 2,719 B gzip for page navigation, including styles and button names. The worker caches those files after connection for offline use and carries a complete cached group through a staged upgrade. The integrated controller and moderation build measured 121,628 B Brotli / 142,548 B gzip for default Flat and 121,726 B / 142,766 B for opt-in Flat. Its opt-in controller group measured 2,353 B / 2,721 B. The opt-in public build measured 120,457 B Brotli and 141,298 B gzip for Flat. [Download checks](../scripts/check-downloads.mjs), [controller workflows](../tests/e2e/controller-page.spec.ts).

Six alternating headless Chromium pairs with ANGLE Metal on the M2 Pro compared `acb9183` with `3a42cba`. All six startup metrics stayed within 5% by paired median. Cold first console measured 332 → 322 ms. Returning first console was 114 ms on both revisions. The production High scene also ran the repository's `stress-3d.nds` homebrew at 88.17 fps unthrottled in a separate sample. Median drawing and gameplay frame interval was 16.7 ms, with actual LCD texture uploads. [Startup pairs](benchmarks/startup-input-acb9183.json) · [Metal workload sample](benchmarks/runtime-metal-acb9183.json)

## Perceived performance pass (2026-12-07)

Every comparison below alternated production builds of `b1fae4c` (base) and the
branch, served locally by `wrangler dev`, in Playwright Chromium with ANGLE
Metal on an M2 Pro at 1280 × 800. CPU slowdown used CDP throttling. These are
desktop simulations, not physical-device acceptance; phone coverage remains in
[DEVICE_CHECKLIST.md](DEVICE_CHECKLIST.md). Each sample is in
[perceived-performance-8e0a30b.json](benchmarks/perceived-performance-8e0a30b.json),
and the tables give medians.

### Adopted

**First sound without a frozen frame (`113db20`).** Chromium's first
`AudioContext` blocks the main thread for 130–150 ms while it starts the audio
service. The unlock gesture now paints its response first and creates the
context after that paint. An idle `enumerateDevices()` call, which needs no
permission, warms the service earlier, and creation then takes about 5 ms.
A cue requested in the meantime plays once the context exists, if it arrives
within `duration.short` of the gesture. WebKit, whose constructor costs 2 ms,
keeps the synchronous path.

**Menu destinations ready before they are opened (`85ef885`, `7de5506`).**
Pointing at, focusing or opening Menu loads the preferences chunk, and the
remaining destinations load in an idle callback after the first open. A loaded
chunk renders synchronously on the frame that opens it, without React.lazy's
first suspension and its roughly 300 ms fallback throttle. Loading lines appear
only after `duration.short` (133 ms), inserted rather than revealed so screen
readers still announce them. Keybinds stays out of the menu-wide warm-up
because its code is meant to download only when that workspace is wanted. It
loads when Keybinds is pointed at, focused or opened.

| Step (1× / 4× CPU) | INP base → branch | Longest frame base → branch |
| --- | ---: | ---: |
| First Menu open | 224 → 80 / 240 → 88 ms | 183 → 33 / 200 → 33 ms |
| Colour swatch | 72 → 40 / 80 → 48 ms | 50 → 17 / 67 → 33 ms |
| Open a workspace (Accessories, Theme, Keybinds, Graphics, Scrapbook, Games) | +0–8 ms | unchanged (17 ms) |

Base builds showed a loading line for 10–350 ms on each workspace's first open,
including the 4× CPU, 1.5 Mbps / 150 ms profile. The branch showed none in either
profile. Opening a workspace now costs up to one more 8 ms INP bucket, because
its complete content renders on the opening frame. That is the accepted trade:
the finished content arrives 300 ms or more sooner. The model picker became
visible 42 ms after the first Menu click, against 489–840 ms before.

Rendering the picker on the first open also changed which button receives
focus. Keyboard and controller opens focus the first button, which on base was
Power on only because the picker was still loading. While the console is off,
Power on now claims that entry explicitly (`8e0a30b`), so a controller without
a D-pad can still reach it.

**Colour and model changes without recompiling shaders (`48d9347`).** Replaced
materials are disposed only after the renderer has drawn a frame with their
successors. Programs the next frame shares therefore keep a non-zero use count
instead of being deleted and compiled again.

**Model parts built in the geometry worker (`79f144e`, `f136973`).** The
original DS tray, DS Lite knuckles and DSi XL deck were procedural parts built
on the main thread after the baked model arrived. The worker now builds them
next to the baked decode, with a 3 s timeout and the main-thread path as the
fallback. The worker output matched the main-thread bytes for all three parts.

| Cold start, longest Long Animation Frame | Base | Branch |
| --- | ---: | ---: |
| Default model, 1× CPU | 184 ms (204, 172, 184) | 91 ms (95, 90, 91) |
| Default model, 4× CPU | 602 ms (612, 573, 602) | 336 ms (336, 333, 352) |
| DSi XL, 4× CPU | 423 ms (480, 407, 423) | 325 ms (353, 325, 317) |

Median blocking time fell from 128 to 35 ms at 1×, 583 to 329 ms at 4×, and 398
to 287 ms for the DSi XL. First contentful paint was not later in any
condition (1×: 104 → 100 ms; 4×: 208 → 188 ms). At 4× CPU the longest frame of a
model switch fell from 250 to 117 ms for DS Lite and from 167 to 83 ms for the
DSi XL. The Camera and original DS switches were unchanged (67 and 50 ms).

**Emulator code during the launch cover (`3abbc0c`).** Tapping a game starts
importing the core glue and the game renderer while the 83 ms white cover plays,
and the renderer loads alongside the core instead of after it. The core's WASM
is still fetched only when the game app starts, so inserting a cartridge still
downloads no core. Tap to running, three pairs each:

| Profile | Base | Branch |
| --- | ---: | ---: |
| 1× CPU, local network | 186, 228, 210 ms | 196, 194, 188 ms |
| 1.5 Mbps / 150 ms RTT | 418, 408, 425 ms | 358, 346, 349 ms |
| 4× CPU | 184, 185, 184 ms | 186, 168, 184 ms |

### Checked and left alone

- **Pen to ink in PictureChat** already draws in the same frame from coalesced
  pointer events. The benchmark's 31 ms is about two frames of measurement
  overhead. PictureChat's flat journey (power, home, open, join, draw, send) had
  no long frames even at 4× CPU. Its durations are authored animations.
- **Returning to 3D from Flat view** costs 117–133 ms at 4× CPU, mostly shader
  compilation in a new WebGL context. Keeping the renderer alive in Flat view
  would hold GPU memory and power in a view that does not need it. The first
  1× round suggested the branch was about 10 ms slower here. A four-pair repeat
  and isolated profiles showed no difference: across seven samples the longest
  frame had a 62 ms median on both builds.

### Rejected

- **Baking the tray and knuckles into the shipped models.** This removed the
  main-thread build but added 447 KB to the original DS download and 220 KB to
  DS Lite, past the download budgets. Building the parts in the worker gets the
  same main-thread saving without the bytes.
- **Fetching the emulator core when a cartridge is inserted.** This would save
  most of a first launch's wait, but it spends megabytes on an insertion that
  may never be launched. `game.spec.ts` keeps insertion free of core requests.

### Deferred

- **Underside label textures.** The DS Lite markings canvas (2048 × 1138) costs
  about 58 ms at 4× CPU when uploaded. Deferring it needs a placeholder texture
  that keeps the same shader program, plus a render invalidation.
- **Precompiling the next model's shaders.** First switches to a model still
  compile its programs.

Download budgets pass in all three CI configurations. Exceptions that sat at an
exact limit now have 5% headroom (`b744e9e`), and the `loadModel` exception
grew by the worker-parts glue (`79f144e`).
