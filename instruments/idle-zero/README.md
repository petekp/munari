# idle-zero

CI gate: mounted quiescent captured sources produce **0 paints/s**, measured
separately with live updates disabled and enabled, a `SurfaceCanvas` that
sets no `frameloop` draws **0 frames/s** while idle, and the shared placement
observer requests no animation frame at rest yet reports every move. It
counts paints, R3F frames and animation-frame callbacks, not GPU time.
`npm run gate:idle-zero`.

- `main.ts` mounts N sources and measures a quiet window for each live policy
  after its initial paints settle. A later DOM mutation must produce a paint.
- `run.mjs` requires complete samples for both policies. A second run requests
  recurring native browser paints: frozen content must decline them, and live
  content must fail the same zero-paint assertion. Both runs require actual
  capture capability and complete under a 180-second deadline.
- `canvas.tsx` mounts twelve Surfaces on a `SurfaceCanvas` with the default
  frameloop and counts R3F frames in `useFrame`. `run.mjs` requires frames
  before the idle window, 0 frames during a 3 s idle window, at least one
  frame after a DOM change inside a Surface, and at least one frame at the
  new size after a viewport resize. The same page with `?frameloop=always`
  must draw in the idle window, or the counter measures nothing
  ([decisions #87](../../docs/decisions.md#87)). The runner also counts
  animation-frame callbacks by the module that requested them, and at rest
  the page must run none. three's WebGPURenderer starts its own loop, which
  no public three API stops; SurfaceCanvas runs that loop's step from its own
  frames through three's private `_animation` field. Each drawn frame must
  advance three's `renderer.info.frame`, so a frame three did not step fails.
  A half-pixel layout shift above the cards must draw. The page also mounts
  a `Surface.Prewarm` inside a `<Loading>` boundary. The boundary must
  load within 4 s of the Surfaces presenting, the lab's late notice, and the
  idle window starts once the prewarm is ready.
- `placement.ts` watches boxes with the shared placement observer
  ([surface #42](../../docs/decisions/surface.md#42)) and moves each one by
  a different route: a stylesheet rule, a layout shift, ancestor transforms,
  an inline style, a Web Animation, a transition, nested and document
  scrolls, partial and full clipping, a zero-size marker, element
  replacement and a viewport resize. At DPR 1 and 2 `run.mjs` requires 0
  animation-frame callbacks at rest for each case, at least one report
  after the move, and a last report equal to the settled box. A box that
  overflow clips above and below cannot be held, so that case must keep
  reading. 24 watches at rest must run no callback for 2 s.
  `IDLE_ZERO_FAULT=poll|traps|mutations` serves the observer with one part
  broken, and `IDLE_ZERO_FAULT=three-field|three-step` serves the renderer
  frame step without three's field or without its step.
  `IDLE_ZERO_FAULT=prewarm-presenter` builds the prewarm as presenters that
  wait to be shown. Each must fail the gate.

Two policies in `run.mjs` are the durable part; copy them into any
future browser-driving instrument:

- **Capability absence is environmental, not a regression.**
  `drawElementImage` is an origin-trial API, so a Chrome without it
  makes the gate warn and exit 0. `STRICT_CAPABILITY=1` turns that
  into a failure where the capability must exist. Past a successful
  capability probe, everything fails for real: a page error, a
  timeout, or a nonzero idle delta.
- **The launch flags are part of the measurement.**
  `--enable-features=CanvasDrawElement` plus
  `--disable-backgrounding-occluded-windows` and
  `--disable-renderer-backgrounding`. A backgrounded renderer stops
  compositing, which would produce the zero-paint result for the
  wrong reason. Drop the flags and the numbers come from a browser
  that cannot do what is being measured.
