# Decisions: the capture pad

The pad a capture holds around a Surface root for the ink it paints outside its border box, and how the pad follows chrome that changes or moves. The other rules for a root's chrome are in [chrome.md](chrome.md). Code cites each rule as `decisions.md #N`; the [index](../decisions.md) maps every number to its file.

<a id="97"></a>

## #97 — A capture pads for the root's outer chrome only where a presenter draws the pad

`measureSurfaceChrome` reports `outset`: how far the root's outline, outer box-shadows and outside list markers reach past the border box. The capture store grows by that, plus one clear texel, rounded up to a whole CSS px where that is a whole texel count. The clear texel lets a magnified outline's outer edge filter instead of being cut by the plane. The rounding stops an emulated device scale from moving the box by a texel.

The store is padded only while a presenter of its part draws the pad. Otherwise the parked host stays clipped at the box, as the scene will draw it, and the store costs no extra texels. The source runtime asks before the first capture and again when the chrome, a declaration or the part changes (`surfacePadDraw.ts`). A Surface.Mesh mounted later than its source costs one more capture for the re-cut.

The texture's uv rect selects the box inside the store, so uv 0..1 is the box for every material. On `/gpu` the shader reads the box from the frame's `paintOrigin`, so a carried paint (#15) keeps its pad.

### Who draws it

On three.js, the default material grows its plane over the pad when it blends on a flat plane and cuts no corners. A corner cut beside the pad's ink would notch an outer shadow, so a material that cuts corners draws the box alone.

A custom material or a finish keeps the box, and a second mesh draws what the content left of the padded raster (`surfacePadMaterial.ts`). The two meshes rasterize their shared edge separately, so a translucent apron can seam there under motion. The pad mesh follows the content's visibility, order, opacity, side and depth state, and is hidden for a material with a `positionNode`. Where the root paints outer ink, the content is cut at the radii, so no ink shows in the corners where the pad mesh is hidden or absent (#118). Three routes were rejected:

- Scaling the pad's alpha after composing leaves the pair too opaque below opacity 1, so the weight is taken from both sides already scaled. The mask is taken before the opacity, by custom materials (#99) and by a finish that lights the capture.
- Hanging the pad mesh from a `Group` breaks its draw order, because three sorts by the nearest Group's render order first.
- Loading the pad material with `import()` saved only 43 B gzip.

On `/gpu`, the default material draws the pad when the capture carries any rounded corners. `deform` moves the pad with the card. A custom material or a finish draws the box, cut at the radii, over a second draw that lays the pad (`gpu/surfacePadDraw.ts`). That draw runs the material's own vertex stage, so the pad bends with the card. A Surface keeps its previous material until the pad's pipeline is built too. The cast shadow and the pointer gate use the box alone. `pageShadow()` draws no CSS layers where the pad is drawn, because the store holds them.

A capture differs from the page by at most 1 level in a shadow's faint outer edge, the precision of 8-bit premultiplied alpha.

### When the chrome changes

A paint whose chrome needs a larger pad waits for a paint captured at that pad, and the presenter keeps the previous one meanwhile (`gpu/surfacePadHold.ts`, `surfaceSourcePad.ts`). On HTML-in-canvas `/gpu` waits one more frame for the browser to commit the pixels (#60). An old paint drawn with new chrome showed a hover's outline clipped at the old pad's edge.

A shrink holds nothing. Paints upload at the larger pad until a paint read after the shrink has landed, and then the store moves. Held like a growth, a card whose slide was reversed stood at 14.2 px for 3 frames instead of reaching 8 px.

The outset covers every value a running animation or transition on the chain will give the box-shadow or outline (`animationReach.ts`), so the pad moves once, when the motion starts. Padding only to the current value moved the pad on every capture, and the card showed every third frame. Three cases need care:

- An easing can pass its last keyframe, so keyframes are read at the easing's extreme weights: `cubic-bezier(0.3, 1.8, 0.6, 1)` reaches 139.8 px where its keyframes reach 120 px.
- A shadow that reads an animated custom property has no box-shadow keyframes, so the animation is sampled at the values where it turns. A property derived from the animated one by an element between them is missed.
- A reversed transition's keyframes reach less far than the pad, so the outset keeps the previous paint's while a finite animation still moves the ink.

`animationReach.ts` loads on the first measurement that finds outer ink or an animation, so a page with neither never fetches it.

snapDOM strips the inset outline and shadow of the element it is given, so a root's survive only because it captures the parking frame around the root.

### What checks it

`probe:gpu-pad-transitions` checks changing and moving chrome on both bindings. `gate:handoff-fidelity` compares its `shadowed` layouts with the page. `probe:gpu-pad` and `probe:pad-mesh`, run by hand, check the pad's pixels and cost. `animationReach.test.ts` and `capturePad.test.ts` in `tests/conformance/`, `surfacePadDraw.test.ts` and `surfacePadHold.test.ts` check the rules.
