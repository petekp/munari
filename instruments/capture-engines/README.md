# capture-engines

Every capture engine holds the same source laws, against its REAL
rasterizer. `npm run gate:capture-engines`. Local; CI membership is
unchanged.

The paint conformance suite runs these laws against a fake rasterizer,
which proves the shared helper's arithmetic and nothing about pixels.
This gate runs them once per engine in a browser and judges:

- the capture holds the DOM's colors (worst channel within 4/255 of the
  CSS values on both flat halves — 0/255 measured on both engines),
- the native raster preserves four colored quadrants at double density and
  clears the complete backing store; separate X/Y scaling and partial-clear
  controls must produce wrong pixels,
- a still subtree paints 0 times in a 2s window,
- eight mutations in one task produce one paint, not eight,
- the host is born painting nothing and `setHostPainted` round-trips,
- the parked host is `position: fixed`, at the asked-for box, taking no
  pointer events: the native engine's at the viewport origin, the snapDOM
  engine's wholly left of the viewport,
- the receipt after a resize names the new box, and `resettle()` cuts
  the backing store to exactly that box,
- the shared motion matcher preserves a named CSS keyframe's clock when its
  original has a transition that the clone lacks; this browser case runs once,
- **both engines draw the same pixels for the same subtree**, in two
  states. The fixture holds one of everything a structural clone cannot
  inherit, because a subtree that needs nothing rebuilt proves nothing about
  the engine that rebuilds it:
  - a `::placeholder` ruled from outside the captured root, whose type Munari
    puts back into a snapDOM capture, and an `appearance: none` checkbox
    wearing a `:checked::after` tick over a translucent `::before`, which shows
    a pseudo-element drawn twice
    ([platform #24](../../docs/platform.md)),
  - a headline set in a face declared by a stylesheet on **another origin**,
  - a 3px inset outline and a 7px inset shadow on the fixture's root, which
    snapDOM strips with the root's outer shadows unless `snapdom.ts` puts
    them back,
  - an image whose bytes have to be inlined (`mark.png`, 48×48, four flat
    quadrants behind a disc — any stable image would do; flat color keeps
    the resampled stage from turning every tolerance into a judgment call).

  The guest origin is a second port `run.mjs` serves, sending the CORS
  header a font host sends. A different port is a different origin, so the
  sheet is opaque to `cssRules` exactly as a hosted one is. A different
  hostname is not an option: `localhost` resolves to ::1 on macOS and a
  server bound to it refuses `127.0.0.1` outright.

  The fixture also reports whether it covered anything — the sheet still
  opaque, the guest face resolved, the image decoded — and the run fails if
  any is false. Two engines agreeing on a fallback face is a pass that
  proves nothing, and `document.fonts.check()` reports exactly that pass: it
  answers true for a family the document has never heard of, because the
  fallback it would use is available. The array `fonts.load()` hands back is
  the honest probe.

  Judged on 4×-downsampled blocks: SVG rasterization and direct compositing
  disagree on glyph and hairline EDGES by a subpixel, while a structural
  fault is wrong across whole blocks, so averaging first separates them.
  - `rest` — whole-number density, no floor. 0 of 3000 blocks differ; 88
    differ (worst 222) when the faces are read once per document and a
    cross-origin sheet is skipped, which is the regression that shipped
    ([decisions #62](../../docs/decisions/capture-pacing.md#62)).
  - `carried` — 2.09× across and 0.957× down: a resize in two steps in one
    task, as a drag makes, so the band keeps the store cut for the first step
    (578×220 at 2.4×1.1) under the second box (276×230). Every glyph edge
    falls between samples and the law is on the block mean: 0.00 today.
    Both stages check that the band held, because a store cut exact tests
    no band at all.

  Provocations, measured 2026-12-07: a carried mean of 85.65 (worst 255)
  when the rasterizer answered at the granted density and the source
  stretched it, which the earlier fixture passed at 0.00 because its store
  was exact; and both band checks failing on both engines with the band
  removed from `storeForBox`. On the smaller fixture before that, 7 blocks
  (worst 156) at rest with the field shim removed.

  On a failure all four PNGs are written to a temp directory the run names.

`main.ts` measures; `run.mjs` drives the page once per engine and
judges. The capability policy is asymmetric on purpose: HTML-in-canvas
rests on an origin trial, so its absence warns and the run continues on
snapDOM alone (`STRICT_CAPABILITY=1` makes the absence a failure).
snapDOM needs only a document, so a snapDOM failure is always real —
which is what makes this gate runnable on a machine that cannot run
`idle-zero` at all.
