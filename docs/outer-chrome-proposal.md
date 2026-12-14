# Outer chrome: a proposal

Status: partly built. [Decision #97](decisions/chrome-pad.md#97) pads the
capture where a presenter draws the pad. Surface.Mesh's default material grows its plane over the pad,
which this proposal argued against. A custom material and a finish draw it
through a second mesh, as Option B's chrome pass. That mesh is imported
statically, because `import()` saved 43 B gzip (decision #97). `/gpu`'s
default material grows its plane's apron over the pad, and `deform` bends
that apron with the card. A `/gpu` custom material or finish draws the box,
and a second draw lays the pad under it through the material's own vertex
stage (decision #97). The rest is unbuilt.
[Decision #90](decisions/chrome.md#90) is the interim rule for the paths
that still draw the box, and its development warning fires only there. Nothing here is measured unless it says so.

## The problem

A Surface root's outline and outer box-shadow paint outside its border box.
Neither renderer draws them:

- A capture holds only the drawn root's border box
  ([platform #9](platform/capture.md#item-9)). snapDOM is called with
  `outerShadows: false` (`packages/react/src/snapdom.ts`), so its raster stays
  the size of the box.
- Surface.Mesh draws a plane the size of the box (`match-dom` placement) or
  the size the scene gives it (`manual`). Every material path cuts coverage
  to the rounded box. Nothing on this path reads `chrome.shadow`.
- `/gpu` draws CSS box-shadow layers only when the `shadow` prop is set, in a
  separate, lazily loaded pass beneath the Surface (`gpu/surfaceShadow.ts` and
  three sibling modules, about 1,200 lines). It draws no outline.

So the page shows a ring or a shadow that the scene does not, and every
handoff shows the difference. The goal is to draw it, so decision #90 can go.

## What any design has to get right

The handoff contract is zero differing pixels in `gate:handoff-fidelity`.
CSS paints an outer shadow beneath the box and an outline above everything.

Drawing chrome inside the content mesh, on a plane grown past the box, breaks
five things that work today:

1. Discard. The default material discards on masked content alpha
   (`surfaceMeshMaterial.ts`), and every finish path discards on covered
   alpha (`finishNodes.ts`). Outside the box that alpha is 0, so the chrome
   would be discarded before any output step could draw it.
2. Alpha-to-coverage. Opaque rounded Surfaces turn it on
   (`SurfaceMesh.tsx`). A shadow's fractional alpha would come out as
   coverage levels, not a blend.
3. Raster alignment. `surfaceRasterAlignment.ts` treats a plane as flat only
   when position = min + uv × size. A plane whose UV runs outside 0–1 fails
   that test, and alignment switches off.
4. Hit testing. `surfaceHitRegion.ts` checks the corner distance only when
   the Surface is rounded. A square Surface with a grown plane would accept
   hits outside the element and relay points outside its rect. `/gpu` checks
   the 0–1 bounds first (`gpuPointerGate.ts`), and Three does not.
5. Output space. Material paths end in raw Three output, in
   `premultipliedOutput` or in `encodedOutput` after the finish's roll-off.
   One compositing formula gives different edge pixels in each, and chrome
   must not be lit or rolled off.

Custom materials multiply the cost. Outside generated files, lab code calls
`applyCornerMask` at 13 sites and `premultipliedOutput` at 41. Several
materials also build their own texture node from the capture
(`gravityNodes.ts`, `Controls.tsx`, `plumeNodes.ts` and the finish's
`capture.sample`).

So the content mesh, its texture and its materials should stay exactly as
they are. Chrome belongs in its own draw.

## The shared piece: a chrome pass

Each Surface whose root has outer ink gets a second, library-owned draw:

- A plane grown past the box by the outer extent: per side, the outline
  (`outline-width + outline-offset`) and each shadow layer (blur + spread +
  its offset toward that side). A Gaussian with σ = blur / 2 still has about
  2% alpha at the blur radius, so the extent must cover the visible tail.
  The exact cut-off needs a measurement against the page.
- Coverage outside the rounded box only, using the same rounded-box distance
  as the corner mask. Each pixel is weighted by one minus the content's
  coverage rather than cut, so the corner gap gets its shadow and no edge
  pixel is lost. Premultiplied blending (decision #5), no lighting, no
  finish.
- Paint order is open. CSS puts an outer shadow beneath the box and an
  outline above everything. Three draws opaque objects before transparent
  ones, and content is opaque unless `alpha === 'source'` (`SurfaceMesh.tsx`),
  so `renderOrder` cannot put a translucent shadow beneath it. The coverage
  weighting above stands in for "beneath". Whether it matches the page at
  partly covered edge pixels, with alpha-to-coverage on, needs measuring.
  Scenes with `depth: false` (gallery, plume, crystal, gravity) also need
  the pass ordered with its own Surface, whose `renderOrder` users can
  already set (`surfaceFinish.ts`), so a rear Surface's shadow never paints
  over a front one.
- Never hit-testable. It is not registered with the hit region, the native
  route or the relay.
- The same transform as the content mesh, so it follows rigid motion such as
  a lift or a flight. It cannot follow a deformation. Reusing a material's
  vertex stage does not reproduce it: the candidates melt sets x from content
  coordinates (`candidateMeltNodes.ts`), the ripple evaluates its field at
  `uv()`, and the standard path moves the geometry's own vertices
  (`surfaceDeform.ts`), which a second mesh does not share. The ripple
  already draws its own hand-written shadow material for this reason.

Handoffs happen at the rest pose, so the gate judges chrome only there.
[Chrome while bent](#chrome-while-bent) says what chrome does on a bent
surface.

`/gpu` can host the same pass beside its shadow pass. Its plane already
supports a bleed apron (`buildPlaneArrays` in `gpu/gpuGeometry.ts`), which
returns transparent outside 0–1.

Both options share this cost. Each Surface with chrome gets one more draw,
or two when it has both a shadow and an outline. Its fragments are the apron
only. An
800×513 card's apron is 0.6% of its area for a 1 px outline. It is 3.9% for
`0 6px 18px -12px` (812×525: top 0, bottom 12, sides 6) and 16% for a 24 px
blur on every side, before the tail. A page with no outer ink pays nothing at
run time. The pass belongs behind a dynamic `import()`, so it pays no bytes
either.

## Option A: draw the ink analytically

The pass computes the ink from computed style. Outlines are a ring between
two rounded-box distances (`surfaceRadiusDistance`). Shadows use the erf
Gaussian that `/gpu`'s shadow pass already implements, ported to TSL.

- It cannot meet zero differing pixels. Chrome antialiases a
  rounded ring and blurs a shadow with its own rasteriser, and a shader
  approximation differs at edge pixels. Only `solid` outlines are in reach;
  `dashed`, `dotted`, `double` and the focus ring (`outline-style: auto`)
  follow platform paint rules.
- It works for every source kind and both engines, because it reads
  computed style.
- It adds a ring term and the erf port to the deferred chunk. The bytes are
  not measured.

## Option B: capture the ink

The capture includes the ink, and the chrome pass samples it:

- Pad the capture so it holds the outer extent. Platform #9 measured that
  drawing a padded wrapper recovers ink outside the box: 12,000 red pixels
  against 0 for a `box-shadow: 0 60px` test.
- Keep the content texture exactly the box, so no material changes. The
  padded raster feeds a second texture that only the chrome pass samples.
  How to split them is open. One way blits the box region into today's
  capture canvas. Another uploads a sub-rectangle. Each costs something per
  capture, and neither is measured.
- The pass shows what the page painted, for any outline style and for focus
  rings, so zero differing pixels is reachable at rest.
- It adds the padding, a second texture and the pass to the deferred chunk.
  That should be smaller than A, because it copies no paint rules. The bytes
  are not measured.
- Each capture's raster and upload area grow by the apron above, and the
  split adds a copy.

Five unknowns decide whether B works.

1. The padding must be transparent. Today the content root carries the app
   background into the texture's corners, which is why the corner mask
   exists. A host with a background would paint the apron opaque.
2. snapDOM with `outerShadows: true` is not measured for outlines. Our comment
   in `snapdom.ts` says snapDOM strips root shadows and outlines by default.
3. Adopted sources have no library host. The consumer's element is the
   canvas's immediate child ([platform #10](platform/capture.md#item-10)), so
   padding it changes its layout. B needs a wrapper there, which changes the
   adoption contract.
4. Padding must be whole device pixels, not whole CSS pixels. At device scale
   1.5, a 1 px pad moves the content raster by half a pixel.
5. `/gpu` with `shadow` already draws CSS layers. A captured shadow plus that
   pass would draw it twice, so `shadow` must take over the CSS layers.

## Out of scope

`FrameSurface` takes part in handoffs but draws a caller's canvas, with no
capture and no corner mask. `/gpu` video content is not a capture either. A
page's own canvas or video has no CSS ink to carry, so neither needs the
pass.

## Recommendation

Build B, after a spike that answers its five unknowns. B is the only option
that can meet the handoff gate's zero tolerance, and it changes no material.
A cannot meet the gate on rounded or soft ink. It fits only if Pete accepts a
tolerance on chrome pixels, which needs its own decision entry.

The spike runs before any build.

1. Pad a capture host and read the apron's alpha on both engines, with and
   without an app background on `.ui-root`.
2. Capture a solid, a dashed and an `auto` outline, and a two-layer shadow,
   with snapDOM `outerShadows: true`. Compare each with the page at device
   scales 1, 1.5 and 2.
3. Split the padded raster both ways and time each with
   `probe:texture-uploads` on the gallery card with a 24 px shadow.
4. Wrap an adopted root in a host and run `gate:lifting-pointer` and the
   focus checks.
5. Draw a chrome pass for the gallery card at rest, with alpha-to-coverage
   on and `depth: false`, and compare it with the page. Confirm the content
   mesh's pixels, hit testing and raster alignment are unchanged.

Build order after the spike: the Surface.Mesh chrome pass, then `/gpu`'s
outline in the same pass, then removing decision #90, its development warning
and the authoring rule. Each step reports its `gate:payload` delta, its
first-frame cost and its frame cost.

## Chrome while bent

Chrome bends with the card where the plane that draws it bends. `/gpu`'s
default plane carries the pad in its apron, and `deform` places the apron's
points with the box's, so the outline and CSS shadow bend with the card and
nothing switches when a bend starts (decision #97). Surface.Mesh draws the
pad only on the one-segment plane it builds, so a card that bends there is
authored geometry and draws the box. A material that moves its vertices in
its vertex stage hides the pad mesh, and can draw its own chrome, as the
ripple draws its own shadow.
