# Decisions: a press whose release never comes (#33)

How a held press ends when no `pointerup` or `pointercancel` comes for it, part of [#33](input.md#33). Both bindings and every route hear the loss through `onPressLost` in `lostPress.ts`.

- Losing the window's focus or hiding the page ends a held press, because the release can land in another window. The content gets a `pointercancel`, its twins clear and the canvas clears. A 3D control on a Surface gets `onPointerCancel` and no more of that press ([#131](press.md#131)). The native route drops `data-active`.
- On macOS, the browser's context menu takes the release of the right press or Ctrl+click that opened it. The press ends at the next event that shows no button held, usually as the menu closes. If the page called `preventDefault()` on the `contextmenu`, no menu opened and the release still comes, so the press stays open.
- In Safari, a select's list takes the release of the press that opened it. That press ends in `selectUnderMouse.ts` ([select.md](select.md)).

Apart from the context menu, `onPressLost` never ends a press at a move with no button held. Safari sends one just before the `pointerup` of a fast click, and ending the press there lost 24 of 100 clicks.

In Safari on macOS, the press after a list closes comes with no `pointerdown` ([platform.md item 57](../platform/webkit.md#item-57)). `startsPress` recognises the `pointermove` that stands for it, and `onPressLost` sends the renderer canvas an untrusted `pointerdown`. The click count and the focus rules use the same test.

On three.js, a press that can open the context menu captures the pointer at its first drag move or its release, not at its `pointerdown` (`r3fPointerCapture.ts`). In Safari, an element that held the pointer when the menu opened gets the next click, wherever it lands. One case remains: a right press during a drag of another button still loses the next click on the page.

A dial's drag (`use1DOF.ts`) ends the same way, and at a `pointercancel`, which React Three Fiber 9.8.1 passes to no scene object. The dial keeps its place with no momentum and settles in the nearest detent. Only the main button turns a dial.

The rest clock (#88) may end a press at a move with no button held, because no click depends on it. It also drops its presses when the window loses focus, which happens when an iframe takes it.

`followPress` ends a drag in a page's own code the same way, and both entries export it. It hears the pointer at the window, because the pointer gates stop a claimed press's events at the document. A move with no button held ends the drag only when the next event is not its `pointerup`. It then ends as lost, so a release in another window leaves nothing on the pointer after the mouse comes back and moves twice. In the lab and the registry, the `press-owner` lint rule rejects a release listened for by hand.

`followPress.test.ts`, `nativePressLost.test.ts`, `gpuPointerGateLostPress.test.ts`, `r3fPointerCapture.test.ts`, `use1DOF.test.ts` and `restClock.test.ts` check this.
