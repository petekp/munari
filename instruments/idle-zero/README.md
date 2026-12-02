# idle-zero

CI gate: mounted quiescent captured sources produce **0 paints/s**, measured
separately with live updates disabled and enabled, and a `SurfaceCanvas` that
sets no `frameloop` draws **0 frames/s** while idle. It counts paints and R3F
frames, not GPU time.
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
  ([decisions #87](../../docs/decisions.md#87)).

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
