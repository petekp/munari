# Build measurements

Part of the [quality levels proposal](README.md). These check the built
`quality` prop ([decision #83](../decisions/capture.md#83)) on 2026-11-28.

All runs used m2 (MacBook Pro, Apple Silicon) in headless Chrome, at
1440 × 900 CSS pixels and device scale 2, against the lab dev server. The
probe is `instruments/quality/levels.mjs`
([its README](../../instruments/quality/README.md)). The lab canvases
measured set `dpr={[1, 2]}`, which does not bind at device scale 2.

The finishes and glass pages measured below moved to the `/gpu` runtime,
which has no `quality` prop. The probe now covers only the workspace scene,
so the glass bench, runtime level change and pixel identity sections are
dated records that no current check repeats.

## Frame time

Wall time per frame from submitting it to the GPU queue finishing it, so CPU
encoding and GPU work count together: 6 batches of 30 back-to-back frames,
each batch awaited to the GPU queue, median of the batches. Three rounds, each
load in a new browser context, with the level order rotated each round.
Median of the three rounds, with the range of the rounds:

| Scene | high | medium | low | medium / high | low / high |
|---|---|---|---|---|---|
| Glass bench, 12 glass-frosted cards | 2.43 ms (2.31–2.46) | 1.32 ms (1.30–2.67) | 0.68 ms (0.63–0.73) | 54% | 28% |
| Workspace | 1.70 ms (1.70–1.82) | 1.50 ms (1.46–1.57) | 1.39 ms (1.35–1.67) | 88% | 82% |

The glass bench fills the screen, so its time tracks the pixels drawn, as
the proposal's `dpr` runs found (55–67% and 26–32%). One medium round on
it took 2.67 ms; the other two sat within 0.03 ms of the median. The
workspace scene's frame is mostly work that does not scale with pixels, so
the levels save less there. Its canvas also renders on every display
refresh beside the timed frames. This measures how much of a frame budget
rendering uses, not the frame rate a user sees. The glass bench page logs
one console error on each load, on `main` as well: a pipeline could not be
built before its first draw (`Invalid value used as weak map key`).

## A level change at runtime

The finishes page (three cards, `frameloop="demand"`) loaded at `high`,
then the probe clicked Medium, Low and High in its Quality control. After
each click:

| Level | Drawing buffer | Capture scale, all three | Canvas element | Cards in the scene | Pixels against a fresh load |
|---|---|---|---|---|---|
| high | 2880 × 1800 | 2 | same | yes | identical |
| medium | 2160 × 1350 | 1.5 | same | yes | identical |
| low | 1440 × 900 | 1 | same | yes | identical |
| high | 2880 × 1800 | 2 | same | yes | identical |

Buffer and captures reached the new ratio within 5–151 ms of the click. The
canvas requested its next texture in the first animation frame after every
resize. The probe records the animation frame of each `getCurrentTexture`
call on the canvas and requires at least one resize per level change. A
render that only clears also calls `getCurrentTexture`, so this shows a
frame was started, not what it drew. No deliberate fault exercised this
detector, and the pixel comparison runs only after the page settles. The pixel comparison covers the
three cards and a 24 px margin.

## Pixel identity at `high`

Full-page screenshots of the finishes and glass pages from `main`
(`16642a0`) and from this build, with no `quality` and with
`quality="high"`, matched exactly: 0 of 5,184,000 pixels differed. A second
load of `main` also differed by 0, the run-to-run floor. As a control,
`quality="medium"` differed on 238,702 pixels of the finishes page and
2,989,163 of the glass page, so the comparison sees a change.

## What was not measured

First-frame time at each level was not measured here. At `high` the canvas
receives the same ratio as before the prop existed. The proposal's runs found
that a lower ratio did not shorten the wait from bake to lift. There is no
pixel or frame data at device scale 3, on phones, or on the WebGL 2
fallback.
