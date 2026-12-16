# review-notes-occlusion

Local probe: a mesh in front of a Surface keeps a real click off the HTML
behind it (decisions.md #78). `npm run probe:review-notes-occlusion`.

The review notes scene wraps two live notes around a teapot on a turntable.
The probe pins both notes at fixed spots on the body, because the demo keeps
its own notes clear of the spout. The probe picks a point on Mara's textarea that the scene geometry says the
spout covers with the wheel at −132° and nothing covers at −116° and −124°.
It clicks that point with a real mouse at each angle. A covered click must
leave the textarea unfocused, and a clear click must focus it. The fault
check gives the covering mesh a no-op `raycast` at −132°, and the same click
must then focus the note. Turning the wheel afterwards fails if a stale
pointer replay left R3F hovering the note.

Then it holds the pointer still on a point of Mara's textarea and turns the
wheel through the scene graph, with no pointer event, from −116° to −132°. A
press there must not focus the note. Turned back, a press must focus it. This
is the case where the scene moves and the pointer does not, so a walk that
kept a mesh's hits only until the pointer moved fails it.

It runs html-in-canvas and snapDOM in turn (`ENGINE` picks one) and checks
that the engine asked for is the one in use. The snapDOM run launches Chrome
without the `CanvasDrawElement` flag, so it also covers the no-flag path.

It also prints the cost of the test: each mesh's plain raycast, the note's
hit region, and paired frame-interval blocks with the teapot body's raycast on
and off. Paired blocks in one page load then read the body's raycast calls
and time and Chrome's script time per frame in three cases: the pointer
resting on a note, the pointer moving across it, and the wheel turning under a
still pointer. Their arms alternate between dropping every mesh's kept hits
once per frame, the reuse the walk had until 10 Dec 2026, and keeping them.
With the pointer at rest and the hits kept, the body must be raycast on fewer
than 5 frames in 100, and the other arm must raycast it on at least 90. Last it
reads the main thread's script ms per frame (CDP `ScriptDuration`) with the
pointer resting on a note and while a drag turns the wheel. The cost meters
live in `cost.mjs`. Headless Chrome paces frames at 60 Hz, so the frame blocks
cannot show a 120 Hz budget. Results go to the evidence directory as
`results.json`.

The probe serves the lab itself, because its source patches
(`sourcePatches.mjs`) add the switch the paired arms use. `FAULT` names a
deliberate fault, and the run must then fail:

- `every-frame` raycasts every mesh again on every frame, which fails the
  rest bound.
- `pointer-only` keeps a mesh's hits while the ray is unchanged, even after
  the mesh or the Surface moved, which fails the still-pointer presses.
