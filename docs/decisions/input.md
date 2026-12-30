# Decisions: pointer input

Rules for sending pointer input to the side the user sees, and for keeping deformed geometry and hit testing in agreement. Related rules: [overlapping Surfaces](overlap.md), [presses](press.md), [selects](select.md), [lost releases](lost-release.md) and [the caret](caret.md). Code cites each rule as `decisions.md #N`; the [index](../decisions.md) maps every number to its file.

<a id="33"></a>

## #33 — The side the user sees takes the pointer

Exactly one side hears the pointer, and it is the side that is seen (#29). The binding reads which side holds the pixels, not the phase, so hearing changes at the draw that changes them. A canvas that does not hear declines every ray in its raycast. An authored `raycast` wins.

In `pointerMode="surfaces"` the renderer canvas takes no pointer events. An empty element over it, the hit area, takes them in its place (`hitArea.ts`). A listener on the renderer canvas gets a copy of each pointer, mouse, click and wheel event the hit area takes. Preventing or stopping the copy does the same to the event. The copy is untrusted, carries no coalesced events, and is not made for boundary, touch or drag events. A capture listener on an ancestor hears the event and then the copy.

- While a pointer that can hover rests over a relay Surface or a control on one, the hit area is clipped to the outlines of all of them. The page has the rest of the canvas, so a finger there, or the mouse's next move, reaches the page element seen there.
- While a press it claimed is held, it covers the whole canvas. It also does while the pointer is on a Surface but in no outline, as on a posed skinned mesh or an authored `raycast` that is wider than its mesh.
- Otherwise it takes nothing. A touch cannot hover, so its release clears the hit area and the next tap reaches the page.

A Surface's outline is the convex hull of its drawn mesh, and a control's is the hull of its bounding box (`hitOutline.ts`). So a mesh that curves inward also covers the page inside its curve. A hole in `pointerEvents="content"` content, or a scene mesh in front of a card, lies inside the outline. A page control seen there hears its first `pointerover` one move late.

The outlines are kept until a card or its mesh changes, so cards at rest cost nothing measurable. With 12 cards, the clip adds about 0.5 ms of main-thread time a frame while the cards move under a resting mouse, and about 0.2 ms while the mouse moves over still cards. Both bindings cost the same (M5, headless Chrome 159, GPU time not measured).

A `clip-path` on the renderer canvas was rejected, because it clips the drawing too. Taking the whole canvas while a mouse rests on a card was the rule before. A finger on an empty part of the canvas then pressed the canvas, and a control beside the card heard its first `pointerover` one move late (`probe:press-reach`, 2026-12-30). The probe covers one flat card that faces the camera.

At a change of side, the side that loses cancels its relayed press and clears its hover twins. The side that gains gets one buttonless move at the last trusted pointer position. A press in the scene holds the end of a landing until its release (#133), and any other press that spans a change ends there. When a deformed mesh changes under a still pointer, the last pointer position is replayed.

[lost-release.md](lost-release.md) says how a press ends when its release never comes.

### The time a copied event carries

The browser stamps an event that script makes with the moment it was made. When a page is busy, that is long after the hand moved, so a control on a Surface that reads speed from `timeStamp` got the wrong speed.

Each event Munari sends from an event of the user's carries that event's `timeStamp`. `withHandTime` in `relay.ts` sets it for every kind. It reads `window.event`, the event the browser is handling now, so no caller passes a time along and a new kind of copy needs no code of its own. The time is an enumerable field of the copy, because React Three Fiber copies an event's fields with `for…in`.

An event keeps its own time when no event of the user's is being handled:

- a hover or departure sent from an animation frame or a React commit
- a cancel sent after a Surface is removed or changes side, or by the timer that ends a lost press
- any copy made while the browser handles an event inside a shadow tree, where `window.event` is undefined

The press counter and the scroll clock read times from the user's events alone, so copies never mix with them.

`relayTime.test.ts` checks this.

### Which draw `/gpu` hits

A draw moves the mesh before the browser shows that draw. So until the next animation frame, a relayed hit reads the mesh and pose of the frame before (`previousMesh.ts`). Reading the latest mesh made presses miss moving rows. Three cases still use the latest frame: a flat Surface on the native route, the order in which Surfaces overlap, and a mesh whose canvas moved or resized with the draw, or that is in its first moving frame when the scene writes `geometry.positions` without `deform()`.

The last eligible color draw at the pointer takes the input, in the order submitted, including the backdrop pass. It takes it across the whole overlap, whether or not a material writes depth, because depth never decides between Surfaces (#150). A hit outside the camera's range does not count. The hit is geometric: it reads no pixels and evaluates no shader alpha, discard or fragment depth. Input masks and `pointerEvents="none"` let the pointer through.

`gate:lifting-pointer`, `gate:gpu`, `probe:gpu-hit-frame` and `previousMesh.test.ts` check this. `gate:fisheye-pointer` checks moving geometry and is run by hand.

<a id="35"></a>

## #35 — Bend a Surface by moving vertices, not in the vertex shader

Bend a presented Surface with `deformSurfaceGeometry(geometry, [w, h], place)` from the frame loop, or `ctx.deform(place)` on `/gpu`. `place` maps content pixels, with a top-left origin and y down, to positions. The helper owns the uv flip, the upload flag and the bounding-sphere reset. Both bindings record whether any point stands more than a thousandth of a pixel off the flat plane, and the native route, the normals and the shadows read that record.

Do not deform in a vertex shader when the Surface takes input. The raycast still sees the flat plane, so every relayed event lands off by the displacement.

A `/gpu` manifest material with `deformsVertices: true` may move vertices when the bend takes no input or its input error is acceptable. The Surface then counts as deformed, so the native route stays off and its shadow follows the bent shape. Of the lab's two, `suckCopy` takes no input, and `flightCard` accepts the error of its bow.

`surfaceDeformLaw.test.ts` runs the same cases against both bindings.

<a id="39"></a>

## #39 — One law picks the pointer route, and one pose feeds both routes

A Surface has two pointer routes. The relay synthesizes the interaction and serves every pose. The native route lifts the parked capture canvas above the renderer canvas, gives it the presented pose as a CSS `matrix3d`, and lets Chrome hit-test the real element. Only trusted events give `:focus-visible`, real `:hover` and the browser's own caret and selection.

`pointerRoute="auto"`, the default, takes the native route where it can, and `"relay"` turns it off. A mesh whose scene `onPointer*` handlers must fire needs `"relay"`, because the browser owns the pointer on the native route.

`routeFor` in core is pure and picks one owner. Both the `matrix3d` and the relay's hit point come from `surfacePose`, so they cannot drift.

The native route needs a plane the library built, that nothing deformed (#35) and no authored raycast reshaped, with one interactive pose per capture source and nothing nearer at the pointer (#78, #145). Otherwise the Surface relays.

The lifted canvas follows these rules:

- It hides with `visibility`, never `opacity`, because a root at `opacity: 0` captures as blank.
- Its z-index is one above the tallest explicit z-index between the renderer canvas and the document.
- It is fixed inside the dock (#128), so a `transform` or `filter` above the dock moves its containing block. Both bindings measure that block with three probes and write the pose in its coordinates. A Surface whose block cannot be measured relays.
- It cannot leave a stacking context above its dock. In `pointerMode="scene"`, where the canvas could then win every hit, each lift checks with a probe and relays if it does.

While it is in place, Chrome applies the content's own `cursor` and the library writes none. `[data-hover]` and `[data-active]` are still written on both routes, as twins for the capture.

A pressed look follows the same rule on both routes and with both capture engines (`pressLook.ts`). A mouse press shows from its down to its release. A finger's shows once the finger has rested for 100 ms. It ends when the finger lifts, slides 15 px, is cancelled or its press is lost. So a scroll that starts on a button shows no press, as in Chrome, where `:active` comes 165 to 200 ms after contact. A tap that lifts sooner shows at its release for 150 ms, as long as Chrome shows one, and until a picture of the content has it, for at most a second. A touch that landed during a scroll shows only with the browser's click. The 100 ms is shorter than Chrome's wait because snapDOM already showed a held press after 100 ms.

In Safari, `:active` comes with the contact, so a button on the page there looks pressed about 100 ms sooner than the same button in the scene, and a scroll flashes it (iOS 27.2 Simulator, 2026-12-29). `fingerPressLook.test.ts` and `settledLook.test.ts` check the rule.

At rest, a parked host takes no real pointer, whatever its content's CSS says (`parkAway.ts`). An HTML-in-canvas host stands at the top left of the viewport, and above the page when its Surface sits in an overlay. So its hidden buttons could take clicks meant for the page. `pointer-events: none` on the root does not prevent that, because a descendant can set `auto`. The host is therefore turned away with a hidden back face, which leaves its capture, layout and focus alone ([platform #60](../platform/hit-testing.md#item-60)).

It opens for one relayed hit test, for a ride, while a select's picker stands, and while the host is painted. A hidden face shuts every host inside it, so a host opens together with the parked hosts around it. Disposing a card shuts them again, whatever it was doing. One gap remains: while a card on the native route rides inside a relayed card, the outer host stays open, and its hidden content can take clicks.

Each frame, `/gpu` reads the page for every candidate first and then moves the hosts, because a read after a move forces a style recalculation. A Surface reads again when an earlier one changed route in that frame, or when its host is inside another riding host. Nothing read is kept for the next frame, because a CSS animation on an ancestor sends no event.

`gate:native-pointer` (run by hand), `probe:native-cursor`, `probe:native-route-cost` and `gpuNativeRoute.test.ts` check this. `gate:lifting-pointer` checks the parked host at rest.

<a id="78"></a>

## #78 — A nearer scene mesh takes the pointer from the Surface behind it

A ray hit on a Surface counts only when no other visible mesh is nearer along the ray (`surfaceOcclusion.ts`). Every relay consumer asks the same question.

- Only a `THREE.Mesh` blocks, on the layers of the canvas's R3F raycaster. `Points`, `Line` and `Sprite` never do.
- A mesh or material with `visible: false` does not block. Opacity and `colorWrite` do not count, so a transparent mesh can serve as a hit proxy.
- A mesh must be nearer by more than a relative 1e-4. A closer call goes to the Surface, so a coplanar decal does not block.
- A mesh whose `raycast` does nothing never blocks. That is how a scene opts a prop out.
- A child mesh of the Surface blocks when it is a control: it, or a group between it and the Surface, has a React Three Fiber pointer handler (`surfaceControls.ts`). A child with none is an ornament and lets the pointer through. `onWheel` and `onPointerMissed` make no control.
- #145 covers other Surfaces.

On the native route, a click would reach the lifted HTML through a mesh drawn in front of it. So the binding asks the same question each frame and on every trusted buttonless move and press, before the event is hit-tested, and parks the lifted canvas where it is covered. A press with no move before it, such as a touch, was already aimed at the HTML. The binding stops that press and its release, swallows the click, and hands the press and release to the renderer canvas if that canvas hears a pointer there. Under `pointerMode="surfaces"` it hears none over a mesh that is no control, so the press reaches nothing. A press never lifts the canvas again. It returns on the next frame with nothing in front and no covered press held.

A press on a control goes to the control alone, and the page keeps still under a finger on it (#131). Where the Surface declines the ray for one, `pointerMode="surfaces"` keeps the canvas touchable over it, past the card's edge too. R3F passes a child's event up to the Surface with a place on the child in it, so the Surface relays its own hit from the event's list. With no hit of its own it relays nothing.

A press that starts on the content stays with the content when it ends over a control. R3F still sends the control the moves and the `pointerup`, as it does to any object under a captured pointer, and no click.

R3F makes `onClick` from the browser's click alone, and `pointerMode="surfaces"` keeps that click off the page after a press on a Surface or a control. After a press on a control the gate sends it to the canvas if the pointer is still over a control of that Surface, so `onClick` fires in both pointer modes. A press on the content has made its click through the relay, so the gate sends none. Under `pointerMode="scene"` the canvas hears the browser's click itself, and the Surface stops it, so nothing behind the Surface is clicked. An `onClick` on a group around the Surface hears none either, like its `onPointerDown`.

Raycasts are kept until the ray or one of a mesh's inputs changes, so a pointer at rest over a still scene raycasts nothing. A mesh with an authored raycast, a `SkinnedMesh` and one with morph targets are raycast every time.

`gate:lifting-pointer` presses a control with a mouse and a finger, with the fault `children-are-ornaments`. `probe:surface-occlusion`, `surfaceOcclusion.test.ts`, `surfaceControls.test.tsx` and `surfaceNativeRouteOcclusion.test.ts` check this.

<a id="147"></a>

## #147 — A wheel waits for script only over content the scene hovers

Chrome holds a page's scroll until script has run wherever a wheel listener can cancel the wheel. A listener on the document covers the whole page, so Munari has one there only while the relay hovers a Surface (`relayedHover.ts`). It comes with the first relayed hover and goes with the last. Everywhere else a wheel scrolls the page at once, even while script is busy.

While a Surface is hovered, the listener gives the wheel to its content. It cancels the wheel when the content takes it: a handler prevented it, a scroller moved, or `overscroll-behavior` stopped it. Then neither the page nor an app's camera controls act on the same wheel.

- Only the first wheel of a gesture can be canceled. A gesture that began on the page stays with the page: content under it hears the wheels and nothing in the scene scrolls.
- A relayed hover ends when its Surface leaves a still mouse, on both bindings. A Surface that arrives under a still mouse gets its hover, and an app's `onPointerOver` hears it. Three.js looks once after each frame it draws, and when the page moves its canvas. It waits while a button is held, and starts no hover for a finger or where page content covers the canvas (`surfacePointerLook.ts`).
- `/gpu` finds the hover again after each wheel, from a passive listener, because a page can scroll a Surface under a still mouse.
- On the native route Chrome scrolls the real element, and Munari has no part in it. Chrome looks for the `:hover` of a still mouse only after a scroll or a layout, and the transform that moves a flat Surface causes neither. So when such a Surface moves over, under or off a mouse at rest, Munari also changes its host's `bottom`. That moves nothing and causes one layout (`stillMouseHover.ts`). It waits while a button is held and does nothing for a finger. Parking puts the style back.
- Content can bend its own card when it is hovered, which moves the card from the native route to the relay. The relay takes the hover over, and Chrome's leave from the parked content is kept from it, so the content hears one enter and one leave. Before this, that leave canceled the hover, the card went flat, and Chrome entered it again without end.
- That layout adds 0.04 ms of main-thread time a frame to a plain moving card on `/gpu` in `surfaces` mode and 0.10 ms in `scene` mode, against 0.17 and 0.08 ms on three.js (M5, headless Chrome 159, 60 Hz, 2026-12-29). The limit was 0.2 ms at the upper end of the 95% interval. `/gpu` met it, at 0.11 and 0.13 ms. Three.js missed it in `surfaces` mode, at 0.33 ms. In `scene` mode it met it by only 0.005 ms, which is less than two runs differ.
- On a moving card of 1,000 elements the hover passes from row to row under a still mouse, and each change captures the card again. The limit was no frame over 16.7 ms of main-thread work. In a Chrome trace `/gpu` met it, with a worst frame of 6.4 ms. Three.js missed it in 10 or 11 of 179 frames, the worst at 19.6 ms. Those times include the cost of tracing.

Two costs remain. A hovered Surface with nothing to scroll still makes the page wait. A mouse that moves onto a list and scrolls before the hover lands scrolls the page.

`forwardWheel.test.ts`, `gpuPointerGateWheel.test.ts`, `surfacePointerLook.test.tsx`, `surfaceRelayHover.test.ts` and `stillMouseHover.test.ts` check this.
