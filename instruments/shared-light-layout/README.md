# Materials in a composed layout

The recording workspace puts real buttons, take rows, a waveform, metrics, a
settings form and a product panel into one responsive layout. Seventeen
independently finished regions share one WebGPU SurfaceCanvas and one movable
softbox. A small material button overlaps the waveform. The renderer's rim is
off and its environment intensity stays fixed. The form and product panel use
the Finish Demo's components and the finishes come from the registry.

```sh
npm run build -w @petepetrash/munari
node instruments/shared-light-layout/serve.mjs
node instruments/shared-light-layout/run.mjs "$ORIGIN" "$RESULT_DIRECTORY" html-in-canvas
node instruments/shared-light-layout/run.mjs "$ORIGIN" "$RESULT_DIRECTORY" snapdom
node instruments/shared-light-layout/report.mjs /path/to/saved-result.json
node instruments/shared-light-layout/contrast.mjs "$ORIGIN" "$CONTRAST_DIRECTORY"
node instruments/shared-light-layout/overlap.mjs "$ORIGIN" /path/to/pointer-results.json
```

The server binds to loopback and prints its port and result directory. Use
`MUNARI_LIGHT_PORT`, `MUNARI_LIGHT_RESULTS`, and `MUNARI_DIST` to choose them
and the package build. For a phone, forward its port through a trusted private
HTTPS origin and set `MUNARI_LIGHT_HOST` to that hostname. Open the root to
explore, or open `/?run=1` for the measurements. Leave the page in front as it
moves the light and scrolls. Tap **Mark take** once when prompted. **Saved**
confirms the server received the record.

The timing run rotates three orders of captured unlit HTML, mixed opaque
finishes, and the same layout with the overlapping ceramic button replaced
by frosted glass. Each warm sweep uses the same light path and performs no
pixel reads. The unlit reference explicitly requests its draws so it measures
rendering the same captures while the other arms measure rendering finishes.
The probe records page callback intervals, actual draws, source
paint counters and WebGPU copies with an HTML canvas source. It reads the
renderer’s existing timestamp query results where supported. The GPU interval
includes intervening backdrop work for glass. It excludes CPU work, texture
uploads outside the measured passes, and screen presentation. The report's
repeat intervals resample whole blocks on the same device. It separately
checks whether the demand canvas rests after motion.

In a separate visual run, fully visible regions must have an accepted scene
presentation. The probe samples the same interior strip at three light positions
and repeats the first. An average change of at least one 8-bit RGB level beyond
the repeated-position difference qualifies as a response. Uncovered, transparent
or moved regions stay unverified. In the fault run a single take row uses an
unlit material. The scorer should isolate that row. These samples establish
changes in the rendered material body; they do not establish readable text
everywhere or continuous physical display output.

The desktop driver also edits and saves the workspace name, checks the status
text region in compositor screenshots, reflows the layout, and selects another
take. The contrast diagnostic compares the registry's suggested dark ink
with a light alternative over the actual waveform. It samples the background
under the same high-coverage glyph pixels using a transparent label and a
black/white glyph mask. An unstable repeated background invalidates the sample.

The overlapping button and waveform normally occupy the same scene depth.
The overlap diagnostic makes both regions actionable. At each of four widths,
it clicks three points inside the overlapping button and one point on the
exposed waveform. Each click must activate only its intended control. It
checks the native page, both registration orders for coplanar glass, and glass
raised by two scene units. It verifies the capture engine and saves the event
traces before exiting nonzero if either control receives the wrong click.
Pass `--raised` to the desktop driver to exercise the raised layout there.
The interactive fixture uses light ink for the glass button over the dark
waveform. Both ink choices remain measurable in the contrast diagnostic.

## Section titles during scroll

The scrolling element wraps the canvas host and the workspace. This lets the
browser translate the native section headings and the rendered material layer
together. Open `?canvas=stationary` to replay the earlier arrangement where
only the HTML list is inside the scroller.

```sh
node instruments/shared-light-layout/scrollAlignment.mjs "$ORIGIN" "$RESULT_DIRECTORY" snapdom
```

The runner compares native HTML with both canvas arrangements at a phone-sized
viewport on Chrome. Pass `html-in-canvas` for the other capture engine. Three
heading markers, three captured card markers and a native scroll ruler share
each compositor image. The runner records scripted jumps and forward/backward
touch gestures. It checks the shared-scroller samples against the native
reference and must detect a deliberately displaced card marker. Each phase
reports missing markers and skipped page-clock IDs. The measured offsets
describe the recorded images. A desktop replay does not measure iPhone
display timing.

## Lighting during scroll

Open `/?check=scroll-light&engine=snapdom` in Safari on the phone. Leave the list
still while it scrolls down and back. At each stop the page samples the blue
aluminum Courtyard row on the next draw, then requests a fresh draw with the
same light. It saves the result before inviting you to swipe.

```sh
node instruments/shared-light-layout/scrollLighting.mjs "$ORIGIN" /path/to/result.json snapdom
```

The desktop probe captures compositor screenshots at four scroll stops inside a
single canvas window. The key stays still. It compares every fully visible
material's interior strip with a fresh draw and a repeat at the same position.
The Courtyard row must change with scrolling. The unlit control must keep its
colors without redrawing. Pass `html-in-canvas` for the native Chrome capture
engine.

A separate scroll without screenshots records completed GPU timestamps, draws,
source paints and uploads. It compares the offsets from scroll events with the
offsets at draws, including the turn and return. The first scheduled draw can
see the second offset. Startup time ends at the first accepted Surface
presentation callback. The pixel comparisons cover the sampled stops.

## Comparing material builds

Start one server per staged package using `MUNARI_DIST`, then compare the same workspace in both builds. This example measures frosted glass on desktop Chrome at a phone-sized viewport and an emulated pixel ratio of 3.

```sh
node instruments/shared-light-layout/compareMaterials.mjs "$REFERENCE" "$CANDIDATE" "$RESULTS" glass phone softbox 4 snapdom
```

The arguments after the output directory select the rendered layout (`unlit`, `opaque`, or `glass`), viewport (`desktop` or `phone`), light (`softbox` or `point`), number of pairs, and capture engine. Use a separate output directory per comparison. Serve the builds on different origins with the same fixture settings. The runner alternates build order, checks the actual backing dimensions and timestamp coverage, and saves each sweep’s raw GPU times, frame intervals, paint counts, uploads and idle draws. The first scene callback is timed from navigation. Each timed sweep follows the light for the same duration. Frame counts can vary with scheduling. Once per build, the runner separately captures the visible workspace at two fixed light positions and a repeat, with the crop and scroll offset recorded. The material image check fails if repeated or corresponding pixels differ.

On a phone, open `/?check=material-cost&mode=opaque&rig=softbox&engine=snapdom` over the fixture’s private HTTPS origin. Leave the page in the foreground until it says **Saved**. It submits the sweep and sampled material pixels to that server’s results directory automatically. Use `mode=native` for an ordinary HTML timing control with no renderer. Compare saved device records separately. GPU durations require timestamp support, and the sampled strips describe only those material regions.

## First opaque material in Safari

Build the package and run the fixture server with `MUNARI_STARTUP_PROFILE=1`. Open `/?check=material-cost&mode=opaque&rig=softbox&engine=snapdom&startup=trace&runId=first` over private HTTPS on the handset. Leave Safari in front until it says **Saved**. Repeat with `startup=control` and a distinct run ID to use the same instrumented bundle without enabling its recording hooks.

The receipt contains Safari navigation and resource timing, adapter/device and pipeline API spans, capture reads, usable paints, uploads, and submitted draws up to the first accepted Surface. The reporter matches the Surface, source generation and selected pipeline before summarizing. To inspect the milestones or export a trace-event timeline:

```sh
node instruments/shared-light-layout/startupReport.mjs /path/to/receipt.json /tmp/material-startup.trace.json
```

The trace describes page-clock events. Pipeline promise durations include browser scheduling. A submitted draw precedes physical display. Capture and material preparation may overlap; adding their durations overstates the wait. Fresh navigations can reuse cached assets and driver state.

For a loading-order comparison, also set `MUNARI_STARTUP_PRELOAD_TRIAL=1` on the server. Alternate traced navigations with and without `startupPreload=1`. The hinted arm requests the static-texture loader and two softbox table chunks in the document head. Both arms use the same modules. If the build no longer emits those three chunks, the experiment stops with the missing asset name.

## Checking when a page requests finish lighting

Build the package, then run the browser check against its staged output.

```sh
node instruments/shared-light-layout/lighting-requests/run.mjs packages/react/dist
```

The check holds the opaque shader request open until Chrome requests all three lighting assets. It then releases the shader and waits for the material to reach the scene. It also opens a native page, an unlit Surface, an inactive finish and a page with WebGPU disabled. Each must request zero lighting assets.

## Independent section reveals

Open `?mode=glass&reveal=sections` to reveal the Takes list and the waveform controls independently on the same canvas. The browser check withholds the glass shader for the Mark button. It clicks an already revealed take, samples the waiting waveform against the empty background, releases the shader, and checks the editor’s material. The same check must see the early waveform without grouping.

```sh
node instruments/shared-light-layout/sectionReveal.mjs "$ORIGIN" snapdom
node instruments/shared-light-layout/sectionReveal.mjs "$ORIGIN" html-in-canvas
```
