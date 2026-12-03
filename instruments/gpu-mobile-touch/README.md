# Cold input and sustained touch scroll

This local instrument serves a production Vite consumer of the built `/gpu`
package. It server-renders a native checkbox inside the first retained Surface.
Eighteen cards request live capture. Seven contain independent looping video
elements that start from navigation, and each card carries a changing HTML
marker with a separate native page reference. Each touch phase uses eight
Chrome compositor touch gestures with reversals. The runner starts the first
trace after the tap and runs a second trace after it sees two visible scene
receipts. It does not set the scroll offset with JavaScript.

```sh
npm run build
npm test -- instruments/gpu-mobile-touch/score.test.ts instruments/gpu-mobile-touch/mediaConcurrency.test.ts
MUNARI_MOBILE_TRACE=1 node instruments/gpu-mobile-touch/run.mjs --emulated
node instruments/gpu-mobile-touch/run.mjs --emulated --hold-adapter
node instruments/gpu-mobile-touch/run.mjs --android
```

Emulation uses desktop headless Chrome, a 390 × 760 CSS-pixel portrait viewport
at DPR 2, 4× CPU throttling, 150 ms network latency, and throughput limits of
200,000 bytes/s down and 90,000 bytes/s up. It does not emulate a phone GPU,
video decoder, or display. Android runs use an authorized ADB device
(`MUNARI_ANDROID_SERIAL` selects one when needed) with Chrome already running
and remote debugging available. The runner opens and closes a dedicated tab,
disables its session's HTTP cache, and removes its own ADB mappings. A cold
navigation still shares the phone's process and driver caches.

Set `MUNARI_MOBILE_DIST` to the build directory for a specific revision.
Before and after comparisons use the same device or desktop profile,
capture capability, test command, and clip. One invocation yields one trial.
The runner does not clear browser or system caches. It can record a filtered
script and media timeline plus adapter and device request results with
`MUNARI_MOBILE_TRACE=1`. The default adapter request is undelayed. An
independent `--hold-adapter` trial waits for the real adapter response, then
holds its delivery to Munari until after the tap. The held trial is a
controlled test of native input while the renderer is unavailable. It does
not measure undelayed renderer startup.

`MUNARI_MOBILE_TRACE=1` records scroll jumps larger than 80 CSS px, including
whether the original checkbox is focused and in the captured tree on either
side. `--blur-before-enhanced` is a separate diagnostic that clears the
checkbox's focus before the second trace. Keep natural focus for the normal
measurement.

The eager baseline requests all seven clips from its server-rendered HTML.
For the author-level `--visible-media` comparison, the same first three
videos start from HTML. Distant videos retain the same boxes and request
their unchanged clip when the native row enters a 120 px viewport margin.
They keep their source after activation, including across reversals. Compare
the startup timeline, visible playback evidence and second scroll trace
against the eager run with all other options fixed.

For the native loading control, set `MUNARI_MOBILE_NATIVE_LAZY=1` without
`--visible-media`. The same above-the-fold videos stay eager. The distant
videos keep their source and use `loading="lazy"`. The report identifies
whether the browser supports it. All three policies report simultaneous
playback during touch and the separate post-scroll liveness check.

`serveMobileFixture` in `fixtureServer.mjs` serves the same built fixture to
other drivers. It accepts a package `dist` directory, a `visibleMedia` flag,
and a bind address (loopback by default) and returns a port and cleanup method.
`readMobileState` in `fixtureState.mjs` is callable in the browser independently
of Puppeteer. A driver without Chrome's screencast must qualify its own visual
coverage.

## Observations and checks

- A trial is one cache-disabled navigation, one touchscreen checkbox tap,
  and one continuous touch trace. The population is this fixture and the fixed
  gesture sequence on the named browser, device and profile. The output gives
  direct observations for that trial. It estimates neither a user-population
  percentile nor sampling uncertainty from one run.
- Navigation to first usable means the page's first animation frame in which
  native hit-testing finds the original checkbox at its center. The tap must
  produce a trusted checked input event and preserve the original node and
  checked value through the trial. The undelayed trial reports whether the
  tap preceded renderer readiness. The held trial requires that ordering.
  The checkbox feedback needs unchecked and checked pixels in separate
  images. The page clock tags the trusted input event and identifies which
  images bracket it. The reported interval uses Chrome's checked-image
  timestamp and the input handler timestamp. Optional Event Timing covers the
  next browser paint. The first scene receipt remains a separate timestamp.
- Expected card IDs, vertical positions and current HTML phases are read from
  native reference stripes in each image. Card stripes are sampled on the
  other side of the same image. The public unlit material tints the third
  stripe to distinguish an actual GPU draw from native HTML in each row and
  image. An undetermined color counts as unknown. Fully visible pairs
  measure absolute CSS-pixel displacement. Clipped edges can still prove presence when at least ten CSS
  pixels remain readable. A missing pair fails, and observed full stripes
  have a 3 px drift limit. Phase mismatches can recover across frames. The
  marker uses 256 color codes, with a 76.8-second wrap period longer than the
  two observed traces and readiness wait. The stale metric is the longest
  observed same-row mismatch across images
  separated by 100 ms or less, with a 300 ms failure threshold. The unit tests
  give the scorer blank, shifted and stale images independent of the renderer.
- The scroll trace has eight signed displacement checks. Every straight phase
  samples the native scroll offset on animation frames and at its endpoints.
  It rejects more than 1 CSS px of reverse travel from the farthest point
  reached in the intended direction. The report gives intermediate sample
  counts and the longest gap per phase. Fewer than two intermediate samples
  or reaching the recorder's sample limit fails the offset check. A jump and
  recovery between samples can go unseen. Each phase also needs an image,
  and the complete trace needs at least 20 readable images.
- The playback check bins each swipe into nonoverlapping 120 ms observation
  windows. A window needs sampled change in native scroll position. At least
  two original videos must each increase their browser frame-callback count
  in the same window, while the same native rows remain at least half visible.
  A visibility exit resets that row's visit, even if it returns before the
  window ends. The report gives windows with movement, windows with at least
  two eligible rows, concurrency windows and the sum of their observed spans.
  The 120 ms interval is measurement resolution. The sum cannot establish
  continuous playback between observations. A trace with zero concurrent
  windows leaves simultaneous playback unverified. The post-scroll 350 ms
  liveness result stays separate, including any shortfall. Neither verdict
  changes the scroll and focus checks. Set `MUNARI_MOBILE_PAUSED_MEDIA=1` for
  a counterexample that pauses the original videos after two visible clips
  have produced real frames. Previously decoded frames cannot pass.
- Phase checkpoints record how many videos are decodable and how
  many have produced a frame among rows at least half visible. For each
  clip's first such visibility interval, a native row observer records the
  delay until a video frame callback and flags exits before a frame. A clip
  still visible without a frame is censored by the observation end. These
  callbacks measure the live decoder pipeline. The marker detects stale HTML
  in the composited Surface and does not establish movie-pixel fidelity.
- The report identifies unavailable enhancement, device/viewport, public
  scene receipts, browser animation-frame gaps over 50 ms and the longest
  interval. The enhanced trace starts only after two simultaneous visible
  scene receipts. Each gesture reports how many sampled pairs show scene,
  native or unknown presentation. A mixed or incomplete enhanced trace
  stays labeled as such. A native-only trace gives no enhanced result.
- If the tap focuses the original checkbox, the natural-focus enhanced
  trace starts with its card presenting in the scene. A touch checkpoint must
  take the card beyond the default 960 px residency band and show its original
  input back in the page tree, still focused. Focus and identity must survive
  the whole trace. Browser taps that leave the checkbox unfocused and the
  deliberate blur control cannot establish the focused return.

A missing native reference, unreadable page clock or gap in recorded page-frame
IDs weakens the visual observations. Missing frames cannot establish a worst
drift or prove uninterrupted presence. A phase mismatch that starts before the
first sampled image or continues after the last can outlast its reported
duration. The screencast samples browser compositor images while adding its
own processing load. Browser timestamps and animation frames do not measure
the physical display or finger-to-photon latency.
