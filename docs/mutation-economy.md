# The mutation economy

What a change inside a Surface costs. The other content rules are in
[Authoring for a Surface](authoring.md).

Uploads are driven by the compositor's own paint signal, so a quiescent
Surface costs nothing — idle sources measure 0 paints/s, and CI gates on
it (`instruments/idle-zero`). The budget is spent by things that paint
*continuously*.

Write feeds that mutate in bursts — one coalesced write per tick — and
then go quiet. A panel that updates twice a second is free between
updates; a panel that animates a descendant every frame is not.

On snapDOM the budget is enforced rather than advisory, in two steps. A
Surface that is not `live` spends nothing on a subtree that changes on its
own: the change is not followed, and only the user's input, a resize, fonts,
images, a transition's ends and `repaint()` reach the rasterizer. A Surface's
`live` does not change that on snapDOM ([decisions #64](decisions.md)). A live
`useElementCapture` follows every change, and a rasterized source then leaves 150 ms of
quiet after each capture before it starts another
([decisions #60](decisions.md)), because a whole-panel raster is tens of
milliseconds of main thread and a subtree mutating every frame would otherwise
take all of it — measured 51.4 fps through a drag against 60.1 fps with the
gap. The gap runs from the END of a capture, so a subtree quiet for longer than
the gap captures at once and only continuous mutation is held back: DOM motion
inside a live capture steps about four times a second rather than the eleven
the raster cost alone allowed. Only the capture a lift asks for skips
it ([decisions #65](decisions.md)).

Two consequences worth authoring around. A CSS transition signals at its two
ends rather than every frame, so it costs a couple of captures instead of a
steady stream — but this engine captures neither the frames between
([platform #22](platform.md)), so use one where only the end state has to be
right, and move motion that must be seen outside the drawn subtree. And the
gap paces input echo too: a keystroke or hover inside a Surface that is already
re-capturing can take up to ~240 ms to appear in the texture, against ~90 ms on
a quiet one.

**A focused field is never idle-zero.** Its caret paints the source twice
a second, so a probe holding focus never measures idle. With snapDOM
a blink uploads the texture, with no capture
([decisions #140](decisions/caret.md#140)).
