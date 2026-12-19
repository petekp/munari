# frame-surface

Checks that a public `FrameSurface` — the caller-owned canvas path
behind `@petepetrash/munari/advanced` — draws the generation it reports,
and that its optional presentation fence rejects non-writing and
off-screen passes. `npm run gate:frame-surface`.

The gate loads the page twice, first on WebGPU and then with `forceWebGL`, and
requires the backend Three actually started, so it fails on a host without
WebGPU. Each stage runs in a `SurfaceCanvas` with a demand frameloop. The page
reads the canvas after `render()` returns, in the same task; WebGPU cannot read
it inside a draw callback.

The first stage replaces one live source with another. It then releases and
reacquires the same persistent source three times. Each release publishes two
frames before reacquisition. The gate requires receipts
`[A0, A2, B0, B2, B4, B6, B8]`, a fresh surface epoch for each hold period,
no stale receipt, no clear or wrong-color acquisition render, and sampled RGB
within one channel value. It also checks that live replacement preserves the
mesh, geometry, and material. Acquisition sampling starts at the React mount
commit; renders while the surface is still deliberately absent are excluded.
Rendered colors must remain unchanged under red lighting. The gate reads the
public frame texture rather than requiring a material constructor.
After B8, a second renderer uploads the gate texture's current version, and
the gate canvas draws twice more. The gate requires exactly one such upload, no
further receipt, and B8 in both draws; their color errors count toward the
gate's worst RGB error, so the color controls still fail on color. Three 0.186
makes this upload on its own when another canvas builds a pipeline, and a
runtime that labels uploads at `texture.onUpdate` issues a second receipt for
B8 here. The page also reports the gate renderer's time for `initTexture` on a
version it already holds, an upper bound on what FrameSurface's upload adds to
a draw that uploads nothing.

A classic-renderer stage (`classic-renderer.html`) mounts FrameSurface in a
plain React Three Fiber `<Canvas>`, whose renderer is three's classic
`WebGLRenderer`. It publishes three frames, and a second classic renderer
uploads the texture after the second. The source declares no origin, so each
publish also runs the origin check on the classic renderer's context. The
stage requires one receipt for each
frame, exactly one such upload, and each draw's center pixel within one
channel value of the frame's color.

A second stage draws with color writes disabled, then through an off-screen
target, and finally to the canvas without a new source publication. Each phase
calls the host's `render()` itself, so the host sees the target that phase
uses. The gate requires one unchanged frame receipt and one presentation
receipt from only the final draw. A third stage resizes the source backing
store and verifies the reallocated texture at its new dimensions.

A fourth stage first requires one frame receipt and one presentation receipt
for its clean generation 0. It then publishes once more, still clean, draws a
cross-origin image into its source and publishes again, so the taint arrives
at a publish other than the first. The runner serves that image from a second port without CORS
headers, so the canvas is tainted. While tainted, the stage asks again for
generation 0 under a new presentation revision. The gate requires three renders
with a blank canvas and no frame or presentation receipt, and exactly one
development report of the tainted source. A runtime that kept naming generation
0 after the blank stand-in replaced it fails here on both backends. The stage then resizes
the canvas, which clears its taint, redraws same-origin colors, and requires
one frame receipt for that generation within one channel value and one
presentation receipt (decisions.md #70). With the origin check removed, the
WebGPU run fails on a frame receipt issued while tainted, and the WebGL 2 run
fails on a result timeout because `render()` throws every frame.

The held-draw page (`held-draw.html`) runs on both backends. Once the canvas
has loaded, it replaces the source, changes the material's `side` and sets a
presentation requirement for the new source, all in one commit. The side change
needs a new pipeline, so the canvas draws the mesh with its last built material
while that pipeline builds (decisions.md #81), and that material still samples
the old source. The gate requires the first draw after the commit to show the
old source, every draw to show one source or the other, no frame or
presentation receipt in a draw that shows the old source, and exactly one of
each for the new source, issued by its first draw. `FRAME_SURFACE_FAULT=held-draw-receipts`
serves FrameSurface without its check for that held material and runs this
case alone; it must fail on a receipt for the new source while the old one shows.
CI runs it as `npm run gate:fault -- frame-surface held-draw-receipts`
(`faults.mjs`).

The page counts each one-texel copy of a source canvas into a texture, which
is how `FrameSurface` checks its origin, and logs each copy's time on the page. The presentation and resize stages declare
`origin: 'same'`, and the gate requires no reads of them. The first two
sources keep the default, so the main journey runs with the check. The
tainted stage's source is built by hand without `origin`, and the gate
requires exactly four reads of it: at creation, at the clean publish, at the
tainting publish and at the publish after the resize. Checking only the first
publish after each allocation, removing either check, or treating an omitted
`origin` as `'same'` fails that count.

Two controls must fail the byte-color oracle on each backend. One turns on the
renderer tone mapping `SurfaceCanvas` keeps off (decisions.md #69). The other
samples the canvas before each render, so every sample holds the previous
frame.

R3F currently creates its Canvas reconciler root without strict effects.
Wrapping either the DOM root or Canvas children in `StrictMode` does not prove
an effect rehearsal there. This gate makes no StrictMode rehearsal claim. Its
three explicit release and reacquisition cycles test the lifecycle directly.

The host-output cases use `useSurfaceOutput` and run on both backends. Before it sets a presentation requirement, each page draws the direct and composed passes it will use until an enclosing `<Loading>` reports the canvas loaded, so the output mesh's pipelines are built (decisions.md #81) and its first judged draw is not held. A bundle page then sets the bundle's `needsUpdate`, so the bundle records under the requirement. Its last pixel before that must show the source: the canvas held the output mesh while the bundle first recorded, and only the canvas's own re-recording puts it back. They
require a valid direct draw, a valid composed draw, and a retry after discarded
output. Unrelated, color-disabled, empty, overridden, and stale output cannot
confirm presentation. Color auto-clear, explicit color clear, and a forced
background clear invalidate target evidence; additive and depth-only passes
preserve it. Receipts must agree with pixels sampled after the accepted render.
Bundle cases reject receipts from both recording and later draws while pixels
continue to update. They cover static and dynamic bundles, one placement
diagnostic, and recovery after moving the output mesh outside the bundle.
This path uses an ordinary `CanvasTexture`; it does not use or enable
`CanvasDrawElement`.
