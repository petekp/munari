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

## Manual touch on a private device

Bind the server to a private IPv4 address the phone can reach. On a shared
Tailscale network, use the host’s Tailscale address.

```sh
MUNARI_MOBILE_BIND_ADDRESS="$(tailscale ip -4)" node instruments/gpu-mobile-touch/manual.mjs
npx vitest run instruments/gpu-mobile-touch/manualTrip.test.ts
```

The server prints an instruction page URL and a local output directory. Each
visit to the fixture gets its own result file. Use `MUNARI_MOBILE_DIST` to
select an existing build. Open the instruction page on the intended device
and choose **Start touch check**. Tap the checkbox, scroll to Card 18, then scroll back to the checkbox
and wait for **Done**. Use any number of swipes. Extra movement leaves the
last-card checkpoint intact. **Done** means the server saved that run.

The page sends partial results after the checkbox and last-card checkpoints.
The final sample starts once the list returns to the top, fingers lift and
the scroll position and visual viewport settle. A failed save can be retried
without repeating the trip. The report records navigation and trusted input
timings. It records a touch start only when the browser identifies the touch
pointer that activated the checkbox. It also records sampled scroll distance
in both directions, including momentum, and page animation-frame gaps between the
tap and return. The report separates concurrent frame callbacks from visible
native video elements and from original video sources of visible scene rows.
Those callbacks measure decoder activity. Public scene receipts and JS timing
do not measure displayed video pixels or display latency. The report records
whether the browser supports a secure context, WebGPU and native capture.
Use plain private HTTP for the native fallback observation.

### Graphics and video on a phone

For a graphics run, serve the built package over HTTPS that the phone already
trusts. The server binds to loopback. Point a private HTTPS proxy at its printed
port. Set `MUNARI_GRAPHICS_HOST` to the proxy hostname and optionally
`MUNARI_GRAPHICS_PORT` to a fixed loopback port. The host needs FFmpeg.

```sh
npm run build -w @petepetrash/munari
npm test -- instruments/gpu-mobile-touch/graphics/report.test.ts
node instruments/gpu-mobile-touch/graphics/serve.mjs
node instruments/gpu-mobile-touch/graphics/report.mjs /path/to/trial.json
```

Each card shows an original looping movie beside an amber Munari WebGPU effect.
Each shader samples its own HTML video through the public external-texture slot.
The ordinary HTML stays in the page. The Surface uses snapDOM when native HTML
capture is unavailable. The run exercises authored GPU video playback independently
of moving a live HTML video into a Surface. Use `?slot=copy` for the separate
video-copy slot or `?freeze` to hold the shader's source on one frame while
the originals play. The server prints a private result file for each visit.

Leave the page open for two automatic trips. The first measures page callback
timing without reading pixels. The second samples the rendered canvas. When
the page asks, swipe to Card 8 and back to Card 1. The human trip records
touches and scroll positions, including movement after a finger lifts. The
message **Done** confirms that the server saved the result.

The report requires both a shader-drawn card ID and a readable frame number
encoded into the movie. It counts same-card changes between samples during
forward and reverse travel and checks the corresponding original players.
Read the eligible and advancing counts together. The samples cover fully
visible cards and exclude pairs more than 400 ms apart. Shader output proves
what Munari drew at the sample. Page timing describes browser callbacks.
Neither measures every frame shown on the physical display.

### Native, unchanged, and amber video

Open `/comparison.html` on the private graphics server. Tap **Start comparison**
and leave Safari in front until **Comparison saved**. The page runs six
order-balanced blocks of native video, Munari sampling the same video unchanged,
and the amber shader. All three modes draw one movie-sized picture per card.
A fresh top-level document runs each trial. Timing trips omit pixel readback.
Three additional trips check the decoded frame number and a blue patch that
turns amber only in the effect. The native check samples the player and hit-tests
its visible box. The two Munari checks sample the rendered canvas.

```sh
node instruments/gpu-mobile-touch/pairedResults.mjs comparison /path/to/phone-result.json
```

The report compares whole trips within each block. Its repeat intervals
resample those blocks on the measured phone. Page callback timing cannot
resolve GPU work that fits between callbacks. Open a fresh Safari tab for
a new comparison; the current tab keeps its progress across navigations.

### Cold tap and incoming videos

Start the cold fixture on loopback with `node instruments/gpu-mobile-touch/coldOrigin.mjs`.
Forward an already trusted private HTTPS origin to its printed port. Both
loading policies use this one origin; the runner requires HTTP/2. Use
`MUNARI_COLD_PORT` to select a fixed loopback port. FFmpeg adds a frame number
to the movie before serving it.

```sh
node instruments/gpu-mobile-touch/coldStart.mjs "$PRIVATE_HTTPS_ORIGIN" "$RESULT_DIRECTORY"
node instruments/gpu-mobile-touch/pairedResults.mjs cold "$RESULT_DIRECTORY"
```

The runner alternates eager and nearby-first loading across three blocks
using a fresh, throttled, cache-disabled Chrome for each navigation. It saves
the images' measurements on a common clock with a trusted checkbox input.
The first effect image must show the checked card, the GPU tint, and a matching
row position and phase. Each distant player is counted at its first readable
exposure. A uniform dark interior with no movie code is classified blank;
a nonuniform unrecognized image stays unknown. Missing or clipped images can
hide an earlier blank or an earlier picture.

### Physical VoiceOver

Open `/voiceover.html` on the graphics server with VoiceOver enabled. Swipe
right to **Play previews** and double-tap it once. Listen to what VoiceOver
announces and note where its focus lands. Swipe right to **Save setting** and
double-tap. The second round repeats the task with WebGPU unavailable in that
document. **Skip this round** records an unfinished task.

The first round checks a scene-to-page return. Each round records the original
input, form ownership, reported presentation, input events, and submitted value.
Record the operator's account of speech, focus and any duplicated or missing
control separately. Desktop keyboard and accessibility-tree checks exercise
the fixture but cannot establish the physical VoiceOver experience.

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
