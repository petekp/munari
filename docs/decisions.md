# munari decisions

Code cites `decisions.md #N`. Each decision takes the next free number, #154, and a row below.
Never reuse a number. Keep measured limits with their evidence.

| Area | File |
|---|---|
| Project, packaging and tests | [decisions/project.md](decisions/project.md) |
| Capture and paint | [decisions/capture.md](decisions/capture.md) |
| Capture engines and pacing | [decisions/capture-pacing.md](decisions/capture-pacing.md) |
| Element copy | [decisions/element-copy.md](decisions/element-copy.md) |
| Hiding an element behind its copy | [decisions/element-hold.md](decisions/element-hold.md) |
| Density and the pixel grid | [decisions/density.md](decisions/density.md) |
| Surface API and presentation evidence | [decisions/surface.md](decisions/surface.md) |
| Surface status | [decisions/status.md](decisions/status.md) |
| Surface anchors | [decisions/anchors.md](decisions/anchors.md) |
| When a SurfaceCanvas draws | [decisions/canvas-frames.md](decisions/canvas-frames.md) |
| Removing a Surface | [decisions/surface-removal.md](decisions/surface-removal.md) |
| Surface chrome: radii, outlines and shadows | [decisions/chrome.md](decisions/chrome.md) |
| The capture pad | [decisions/chrome-pad.md](decisions/chrome-pad.md) |
| A Surface's edge light | [decisions/edge-light.md](decisions/edge-light.md) |
| Surface shadows on `/gpu` | [decisions/shadows.md](decisions/shadows.md) |
| A Surface's capture in other draws | [decisions/sampled-surfaces.md](decisions/sampled-surfaces.md) |
| Handoffs between page and canvas | [decisions/handoff.md](decisions/handoff.md) |
| Motion in the canvas | [decisions/motion.md](decisions/motion.md) |
| Handoff fidelity | [decisions/fidelity.md](decisions/fidelity.md) |
| Caret and selection | [decisions/caret.md](decisions/caret.md) |
| Differences gate:handoff-fidelity accepts | [decisions/fidelity-tolerances.md](decisions/fidelity-tolerances.md) |
| Pointer input | [decisions/input.md](decisions/input.md) |
| Overlapping Surfaces | [decisions/overlap.md](decisions/overlap.md) |
| Lost releases | [decisions/lost-release.md](decisions/lost-release.md) |
| Presses and touches | [decisions/press.md](decisions/press.md) |
| Presses on a select | [decisions/select.md](decisions/select.md) |
| Presses on a slider | [decisions/slider.md](decisions/slider.md) |
| Renderer and materials | [decisions/renderer.md](decisions/renderer.md) |
| The `/gpu` runtime | [decisions/gpu.md](decisions/gpu.md) |
| Queued GPU work | [decisions/gpu-pacing.md](decisions/gpu-pacing.md) |
| Surface meshes on `/gpu` | [decisions/surface-mesh.md](decisions/surface-mesh.md) |
| Section reveals on `/gpu` | [decisions/reveal.md](decisions/reveal.md) |
| Landing order of overlapping Surfaces | [decisions/landing.md](decisions/landing.md) |
| Pipeline builds | [decisions/pipelines.md](decisions/pipelines.md) |
| Edges of turned cards on `/gpu` | [decisions/turned-cards.md](decisions/turned-cards.md) |
| Baked environments | [decisions/environment.md](decisions/environment.md) |
| Lab and demos | [decisions/lab.md](decisions/lab.md) |

| # | Decision |
|---|---|
| <a id="1"></a>[#1](decisions/project.md#1) | Public packages, with three as a peer |
| <a id="2"></a>[#2](decisions/project.md#2) | The conformance suite defines kernel laws |
| <a id="3"></a>#3 | Retired: merged into [#75](decisions/lab.md#75) |
| <a id="4"></a>[#4](decisions/project.md#4) | Core speaks in structural shapes that three satisfies |
| <a id="5"></a>[#5](decisions/capture.md#5) | Every DOM-sourced texture is premultiplied and sampled encoded |
| <a id="6"></a>[#6](decisions/project.md#6) | The root entry is curated, and `/advanced` re-exports the kernel whole |
| <a id="7"></a>[#7](decisions/project.md#7) | The kernel grows only when a consumer needs it, and sets no globals |
| <a id="8"></a>#8 | Retired: the gesture types moved into Flight (#32) |
| <a id="9"></a>[#9](decisions/project.md#9) | Focus ships as imported API |
| <a id="10"></a>[#10](decisions/project.md#10) | The flight card stays in the lab until a second consumer exists |
| <a id="11"></a>[#11](decisions/project.md#11) | The published package is staged, with the kernel bundled inside |
| <a id="12"></a>[#12](decisions/capture.md#12) | The capability check runs before a source is built |
| <a id="13"></a>[#13](decisions/capture.md#13) | A source adopts an unparented element and returns it on dispose |
| <a id="14"></a>[#14](decisions/capture.md#14) | GPU storage is reallocated by comparing sizes at upload |
| <a id="15"></a>[#15](decisions/density.md#15) | The backing store is cut exact at rest and floats inside a density band while its box keeps moving |
| <a id="16"></a>#16 | Retired with the passage scene |
| <a id="17"></a>#17 | Retired with the passage scene |
| <a id="18"></a>#18 | Retired: its lessons are in #5 and #14 |
| <a id="19"></a>#19 | Retired with the passage scene |
| <a id="20"></a>#20 | Retired: merged into [#22](decisions/density.md#22) |
| <a id="21"></a>[#21](decisions/density.md#21) | The kernel owns the density laws, and no store exceeds the texture limit |
| <a id="22"></a>[#22](decisions/density.md#22) | The kernel owns the pixel-grid phase law |
| <a id="23"></a>[#23](decisions/lab.md#23) | Tokens a lifted Surface reads live on `:root` |
| <a id="24"></a>[#24](decisions/surface.md#24) | A frame counts as presented only when a receipt names it |
| <a id="25"></a>[#25](decisions/surface.md#25) | A draw releases a presenter only if it reached the screen with color |
| <a id="26"></a>[#26](decisions/surface.md#26) | A removed Surface asks the canvas for one more draw |
| <a id="27"></a>[#27](decisions/handoff.md#27) | A handoff never doubles or drops translucent pixels |
| <a id="28"></a>[#28](decisions/handoff.md#28) | The crossing is a four-phase law in core |
| <a id="29"></a>[#29](decisions/handoff.md#29) | One side is seen in every phase, and more than one may draw |
| <a id="30"></a>[#30](decisions/handoff.md#30) | Carried motion runs through a crossing |
| <a id="31"></a>[#31](decisions/handoff.md#31) | Hold, handoff and lift are the words, and a transition is a function of progress |
| <a id="32"></a>[#32](decisions/project.md#32) | A law with one consumer lives with that consumer |
| <a id="33"></a>[#33](decisions/input.md#33) | The side the user sees takes the pointer |
| <a id="34"></a>#34 | Retired: never assigned |
| <a id="35"></a>[#35](decisions/input.md#35) | Bend a Surface by moving vertices, not in the vertex shader |
| <a id="36"></a>[#36](decisions/capture.md#36) | Another material can sample a Surface that has only a source |
| <a id="37"></a>[#37](decisions/project.md#37) | A kernel law needs a caller, and a declared part needs a presenter |
| <a id="38"></a>[#38](decisions/project.md#38) | Agent tooling uses the existing owners and states its limits |
| <a id="39"></a>[#39](decisions/input.md#39) | One law picks the pointer route, and one pose feeds both routes |
| <a id="40"></a>#40 | Retired: replaced by #43; its wait warning is in #42 |
| <a id="41"></a>#41 | Retired: merged into [#43](decisions/surface.md#43); its postcard budgets live in `instruments/api-all-demos/README.md` |
| <a id="42"></a>[#42](decisions/surface.md#42) | Placement, renderer loss and routing follow the actual canvas and source |
| <a id="43"></a>[#43](decisions/surface.md#43) | Surface is one live HTML component with explicit parts |
| <a id="44"></a>[#44](decisions/density.md#44) | Native text clarity is the default |
| <a id="45"></a>[#45](decisions/surface.md#45) | Retained content keeps React ownership and clips like the page |
| <a id="46"></a>#46 | Retired: removed |
| <a id="47"></a>#47 | Retired: merged into [#43](decisions/surface.md#43) |
| <a id="48"></a>[#48](decisions/capture.md#48) | Resize invalidation, lit sampling and release velocity |
| <a id="49"></a>#49 | Retired: `AGENTS.md` and `docs/README.md` state its rule |
| <a id="50"></a>[#50](decisions/lab.md#50) | One light shades native type, controls and the postcard |
| <a id="51"></a>[#51](decisions/lab.md#51) | Paper geometry supplies appearance, input and shadow |
| <a id="52"></a>[#52](decisions/lab.md#52) | The lamp refracts the page through a hollow glass shell |
| <a id="53"></a>#53 | Retired: merged into [#51](decisions/lab.md#51) |
| <a id="54"></a>#54 | Retired: merged into [#52](decisions/lab.md#52) |
| <a id="55"></a>#55 | Retired: merged into [#50](decisions/lab.md#50) |
| <a id="56"></a>[#56](decisions/lab.md#56) | The headline demonstrates HTML, 3D and shaders |
| <a id="57"></a>[#57](decisions/lab.md#57) | The Light demo reveals together and falls back to native after four visible seconds |
| <a id="58"></a>#58 | Retired: merged into [#57](decisions/lab.md#57) |
| <a id="59"></a>#59 | Retired: replaced by #75 |
| <a id="60"></a>[#60](decisions/capture-pacing.md#60) | Capture is an engine, and the binding never asks which one |
| <a id="61"></a>[#61](decisions/handoff.md#61) | A handoff works without `moveBefore`, and a copy cannot act on the page |
| <a id="62"></a>[#62](decisions/capture-pacing.md#62) | snapDOM pays for fonts once and paces a live source by a period |
| <a id="63"></a>[#63](decisions/handoff.md#63) | Preparation borrows the live node only for a caret or a selection |
| <a id="64"></a>[#64](decisions/capture-pacing.md#64) | What a texture follows, and where `live` applies |
| <a id="65"></a>[#65](decisions/handoff.md#65) | A lift releases the page only onto pixels read after the lift began |
| <a id="66"></a>[#66](decisions/motion.md#66) | Declarative motion stands still while a canvas holds the content |
| <a id="67"></a>[#67](decisions/motion.md#67) | Consumer clocks stop on `onFreezeChange`, before the capture |
| <a id="68"></a>[#68](decisions/handoff.md#68) | A crossing waits for evidence, not for time |
| <a id="69"></a>[#69](decisions/renderer.md#69) | `SurfaceCanvas` renders with `WebGPURenderer`, tone mapping off |
| <a id="70"></a>[#70](decisions/surface.md#70) | No receipt for a frame that could not be drawn |
| <a id="71"></a>[#71](decisions/renderer.md#71) | Surface draws with node materials |
| <a id="72"></a>[#72](decisions/renderer.md#72) | `SurfaceCanvas` draws through `DirectRenderPipeline` |
| <a id="73"></a>[#73](decisions/renderer.md#73) | `SurfaceCanvas` replaces a lost renderer |
| <a id="74"></a>[#74](decisions/capture.md#74) | Capture canvases use CPU storage on a software GPU |
| <a id="75"></a>[#75](decisions/lab.md#75) | The overview leads with a running demo, and one catalog lists the demos |
| <a id="76"></a>[#76](decisions/pipelines.md#76) | A presenter first draws with pipelines already built |
| <a id="77"></a>[#77](decisions/handoff.md#77) | A capture transition applies each update once, behind its cover, within a bound |
| <a id="78"></a>[#78](decisions/input.md#78) | A nearer scene mesh takes the pointer from the Surface behind it |
| <a id="79"></a>[#79](decisions/renderer.md#79) | A finish is data on the Surface, and the canvas lights it |
| <a id="80"></a>[#80](decisions/renderer.md#80) | A glass finish samples one copy of the canvas, decoded |
| <a id="81"></a>[#81](decisions/pipelines.md#81) | A SurfaceCanvas draws nothing whose pipelines are not built |
| <a id="82"></a>[#82](decisions/surface.md#82) | `<Loading>` reports when a scene is complete, and time is only a notice |
| <a id="83"></a>[#83](decisions/capture.md#83) | `quality` scales the native pixel ratio, and `dpr` clamps after it |
| <a id="84"></a>[#84](decisions/gpu.md#84) | `@petepetrash/munari/gpu` draws with WebGPU and needs no three.js |
| <a id="85"></a>[#85](decisions/gpu.md#85) | A `/gpu` material samples video through a slot |
| <a id="86"></a>[#86](decisions/canvas-frames.md#86) | The `/gpu` SurfaceCanvas draws a window of the page, and Surfaces near it stay resident |
| <a id="87"></a>[#87](decisions/canvas-frames.md#87) | A SurfaceCanvas draws only when something asks for a frame |
| <a id="88"></a>[#88](decisions/canvas-frames.md#88) | Ambient motion rests after a pause without input |
| <a id="89"></a>[#89](decisions/fidelity.md#89) | The page paints a held Surface's text the way its copy does |
| <a id="90"></a>[#90](decisions/chrome.md#90) | A Surface root paints only inside its border box where no material draws the pad |
| <a id="91"></a>[#91](decisions/caret.md#91) | A snapDOM copy shows the page's selection |
| <a id="92"></a>[#92](decisions/fidelity-tolerances.md#92) | `gate:handoff-fidelity` accepts one level on a rounded edge's antialiasing |
| <a id="93"></a>[#93](decisions/fidelity-tolerances.md#93) | `gate:handoff-fidelity` accepts one level on content Chrome moves into a focused field's caret layer |
| <a id="94"></a>[#94](decisions/handoff.md#94) | Flight matches Chrome’s launch scale to the viewport |
| <a id="95"></a>[#95](decisions/sampled-surfaces.md#95) | A Surface lends its capture through `textureRef` and can draw nothing in the scene |
| <a id="96"></a>[#96](decisions/fidelity.md#96) | A `/gpu` lifting copy shows the selection as Chrome paints it |
| <a id="97"></a>[#97](decisions/chrome-pad.md#97) | A capture pads for the root's outer chrome only where a presenter draws the pad |
| <a id="98"></a>[#98](decisions/fidelity-tolerances.md#98) | `gate:handoff-fidelity` accepts four levels on a selected line's first and last device column |
| <a id="99"></a>[#99](decisions/renderer.md#99) | A material reads a capture through its texture node's transform |
| <a id="100"></a>[#100](decisions/fidelity-tolerances.md#100) | `gate:handoff-fidelity` accepts one level on a scaled image a case names |
| <a id="101"></a>[#101](decisions/fidelity-tolerances.md#101) | `gate:handoff-fidelity` accepts the clock's rounding on content a linear translation moves |
| <a id="102"></a>[#102](decisions/gpu.md#102) | A `/gpu` Surface stacks by `renderOrder` |
| <a id="103"></a>[#103](decisions/shadows.md#103) | A `/gpu` Surface fades its CSS shadow with altitude only when `shadow` sets `fadeCssShadow` |
| <a id="104"></a>[#104](decisions/fidelity-tolerances.md#104) | `gate:handoff-fidelity` accepts two levels on rotated or scaled content a case names |
| <a id="105"></a>[#105](decisions/capture.md#105) | gate:input-regions accepts one level where the field sits in a translucent group |
| <a id="106"></a>[#106](decisions/fidelity-tolerances.md#106) | `gate:handoff-fidelity` accepts one pixel on Genie's snapDOM landing at device scale 2 |
| <a id="107"></a>#107 | Retired: the discard floor of [#119](decisions/capture.md#119) took its difference to 0 px |
| <a id="108"></a>[#108](decisions/reveal.md#108) | A section's Surfaces enter on one frame, and a keyed section can keep what it replaces |
| <a id="109"></a>[#109](decisions/surface-mesh.md#109) | A `/gpu` Surface's segments can place their cuts |
| <a id="110"></a>[#110](decisions/fidelity.md#110) | A `/gpu` lifting copy shows a text field's selection as Chrome paints it |
| <a id="111"></a>[#111](decisions/landing.md#111) | Overlapping Surfaces that cross together land together |
| <a id="112"></a>[#112](decisions/project.md#112) | `gate:handoff-fidelity` judges only recordings on a software adapter |
| <a id="113"></a>[#113](decisions/fidelity.md#113) | The page slot stands on the device grid under a translated ancestor |
| <a id="114"></a>[#114](decisions/motion.md#114) | Animations step by the time between frames, capped only after an idle canvas |
| <a id="115"></a>[#115](decisions/fidelity.md#115) | An upright logo letter crosses with no pixel changed |
| <a id="116"></a>[#116](decisions/gpu-pacing.md#116) | A canvas keeps at most two frames of GPU work queued |
| <a id="117"></a>[#117](decisions/status.md#117) | Both entries report one SurfaceStatus |
| <a id="118"></a>[#118](decisions/chrome.md#118) | A corner the capture carries is drawn with the capture's own coverage |
| <a id="119"></a>[#119](decisions/capture.md#119) | Surface shaders discard only alpha an 8-bit target stores as zero |
| <a id="120"></a>[#120](decisions/fidelity-tolerances.md#120) | `probe:selection-copy` accepts the glyph ink Chrome's highlight painting clips |
| <a id="121"></a>[#121](decisions/density.md#121) | A client point maps onto the scene from the canvas's own rect |
| <a id="122"></a>[#122](decisions/landing.md#122) | The three.js binding runs the landing law in its canvas draw |
| <a id="123"></a>[#123](decisions/element-copy.md#123) | Element capture draws a copy laid out at the element's sub-pixel phase |
| <a id="124"></a>[#124](decisions/element-copy.md#124) | ElementSurface draws an element's copy on a /gpu canvas, placed by the element |
| <a id="125"></a>[#125](decisions/element-hold.md#125) | An exclusive ElementSurface hides its element while the scene draws the copy |
| <a id="126"></a>[#126](decisions/surface-removal.md#126) | Removing a Surface redraws the canvas before the next paint |
| <a id="127"></a>[#127](decisions/canvas-frames.md#127) | A work claim that ends inside a frame asks for no further frame |
| <a id="128"></a>[#128](decisions/surface.md#128) | A Surface adds one element to its parent, and a copy of its content counts for nothing |
| <a id="129"></a>[#129](decisions/density.md#129) | A Surface's capture scale is a public read, and only a pose placed for the draw proposes one |
| <a id="130"></a>[#130](decisions/status.md#130) | A page reads the browser's refusal of its Surfaces in one place |
| <a id="131"></a>[#131](decisions/press.md#131) | A touch on Surface content keeps that content's `touch-action` |
| <a id="132"></a>[#132](decisions/press.md#132) | A press on Surface content hears its pointer until release |
| <a id="133"></a>[#133](decisions/press.md#133) | A press on Surface content holds the content in place until its click |
| <a id="134"></a>[#134](decisions/pipelines.md#134) | A texture released on a SurfaceCanvas is freed once the canvas cannot draw it |
| <a id="135"></a>[#135](decisions/environment.md#135) | One claim decides a scene's environment, and a bake never draws a pipeline it has not built |
| <a id="136"></a>[#136](decisions/anchors.md#136) | Read anchors with the paint that measured them |
| <a id="137"></a>[#137](decisions/surface-mesh.md#137) | A manifest's vertex attributes bind by location, and a draw waits for each one it reads |
| <a id="138"></a>[#138](decisions/press.md#138) | A relayed press on a disabled control reaches what a real press reaches |
| <a id="139"></a>[#139](decisions/press.md#139) | A relayed press moves focus when and where a real press does |
| <a id="140"></a>[#140](decisions/caret.md#140) | A source that rasterizes a copy draws the caret on its store |
| <a id="141"></a>[#141](decisions/caret.md#141) | A relayed press selects the text a real press selects |
| <a id="142"></a>[#142](decisions/caret.md#142) | A relayed press carries the count of the real press |
| <a id="143"></a>[#143](decisions/capture.md#143) | A refreshed copy is updated in place |
| <a id="144"></a>[#144](decisions/capture.md#144) | The page's rules by id and name also match a copy |
| <a id="145"></a>[#145](decisions/overlap.md#145) | Where Surfaces overlap, the front one takes the pointer |
| <a id="146"></a>[#146](decisions/edge-light.md#146) | An edge light is its own Surface property, drawn beside the card |
| <a id="147"></a>[#147](decisions/input.md#147) | A wheel waits for script only over content the scene hovers |
| <a id="148"></a>[#148](decisions/turned-cards.md#148) | A `/gpu` canvas draws four samples per pixel only while a card is turned or bent |
| <a id="149"></a>[#149](decisions/surface-mesh.md#149) | A bent card at rest draws its small cells joined |
| <a id="150"></a>[#150](decisions/gpu.md#150) | On `/gpu`, depth decides inside a Surface, draw order between them |
| <a id="151"></a>[#151](decisions/canvas-frames.md#151) | On `/gpu`, the camera stands over the window |
| <a id="152"></a>[#152](decisions/anchors.md#152) | A view draws and hits one paint |
| <a id="153"></a>[#153](decisions/canvas-frames.md#153) | When a scroll draws |
