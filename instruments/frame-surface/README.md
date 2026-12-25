# FrameSurface

`npm run gate:frame-surface` checks that a public `FrameSurface` draws the frame it reports, on WebGPU and then on WebGL 2. It serves the package's source, so it needs no build. It fails on a machine without WebGPU, so it also fails under `MUNARI_BACKEND=webgl2`.

It checks that:

- replacing, releasing and taking back a source gives one receipt for each frame drawn, with the right colors
- another renderer's upload of the same texture adds no receipt
- a pass with color writes off, or to an offscreen target, gives no presentation receipt
- a resized source draws at its new size
- a canvas that holds cross-origin content draws nothing and gives no receipt until it is clean ([#70](../../docs/decisions/surface.md#70))
- a mesh that waits for a new pipeline gives no receipt while it still shows the old source ([#81](../../docs/decisions/pipelines.md#81))
- `useSurfaceOutput` confirms a frame only when its output reached the canvas
- the default `origin` reads the source once when it is created and once per publish, and `origin: 'same'` never reads it
- a plain React Three Fiber `<Canvas>` behaves the same

Two controls must fail on each backend: the renderer's own tone mapping, and a sample taken before the draw. `npm run gate:fault -- frame-surface held-draw-receipts` runs the planted fault.

The gate does not check React StrictMode, because React Three Fiber mounts its root without strict effects. The output cases use a plain `CanvasTexture`, not HTML-in-canvas.
