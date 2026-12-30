# Decisions: the edges of turned cards

Rules for how many samples per pixel a `/gpu` canvas draws with. Code cites each rule as `decisions.md #N`; the [index](../decisions.md) maps every number to its file.

<a id="148"></a>

## #148 — A `/gpu` canvas draws with four samples per pixel only while a card on it is turned or bent

With one sample per pixel, the edge of a turned card is a staircase: its left edge strayed 0.375 device px (RMS) from a straight line, against 0.133 px in three.js. So a frame that shows a turned card, a bent mesh or a material that moves its vertices is a solid frame. It draws with four samples per pixel and averages them into the canvas. Every other frame is a flat frame, with one sample.

A canvas at rest or with upright moving cards stays flat because four samples show nothing there and cost time. A flat frame also draws the same inputs to the same pixels every time, which a multisampled pass does not promise ([platform #49](../platform/chrome-faults.md#item-49)), and a handoff compares pixels.

A card counts as turned when a corner is more than 1/8 device px out of line with its neighbor. A draw that writes no color, or lies under the cards as a shadow does, does not count. All draws of one frame use the same count, because WebGPU sets it for a whole pass.

### Building the second set of pipelines

The sample count is part of a pipeline, so each one needs a four-sample version. The first `onFrame` or vertex-moving material that reaches the screen loads `solidFrames.ts`, which builds the versions when the page is idle, one at a time. Only those two can turn a card: the camera does not rotate, and a parent's CSS transform reaches the pose only as an upright box.

- A canvas stays flat until every draw in the frame has its version. It never leaves a card out.
- A new pipeline on a canvas that is drawing solid frames becomes ready together with its version. The shown material stays until then.
- While the canvas draws, only the versions its last frame needs are built. The others wait until it rests, because Safari stops a drawing page for each new pipeline (#155).
- A pipeline with no version keeps its canvas flat, and development warns once. That is a version that failed to build, or a pipeline made outside a Material Manifest.

The four-sample color and depth live in the GPU's tile memory where the browser has transient attachments, from Chrome 146. The textures are freed once the canvas has been flat for a second. A card that swings through upright gives one flat frame, and making them again for the next frame would cost a canvas with glass GPU time.

Four samples cost more on a larger canvas and under a finer mesh, because a finish's shader runs for every triangle that touches a pixel. Twelve cards of 320 × 250 px at 2x cost 0.2 to 0.7 ms more a frame on an M2 Pro. The lab's materials page, a 2880 × 2906 px canvas with fine bent meshes and glass, cost 16.7 ms a drawing against 9.3 with one sample. #149 brings that to 12.6 ms while the meshes rest. A mesh that keeps bending pays in full.

The samples cut the card's straight edges, and its rounded corners keep the fade in the shader (#150). At device scale 1 a card tilted 24° strays 0.180 px, against 0.133 px in three.js, and at scale 2 it is 0.075 px against 0.092 px.

`solidFrames.test.ts` checks this.
