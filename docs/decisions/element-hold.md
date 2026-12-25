# Decisions: element hold

How an exclusive ElementSurface hides its element on the page while the scene draws the element's copy. How the copy is made is in [element-copy.md](element-copy.md). Code cites each rule as `decisions.md #N`; the [index](../decisions.md) maps every number to its file.

<a id="125"></a>

## #125 — An exclusive ElementSurface hides its element while the scene draws the copy

An `ElementSurface` is exclusive by default, so an effect that moves, bends or fades the copy does not leave the element showing beneath it. `exclusive={false}` never touches the element, which stays visible and interactive under the copy.

### What the hold writes

The hold is `paint/pageHold.ts`, shared with the root binding's page slot. It writes `visibility: hidden` and `opacity: 0` inline, both `!important`, sets `inert` and `aria-hidden="true"`, and marks the element `data-munari-held="paint"`. Visibility alone leaves a descendant styled `visibility: visible` showing. The element keeps its box, because the Surface is placed from it (#124). `clip-path` was rejected, because it changes what the residency IntersectionObserver sees.

The hold starts once the scene has drawn the copy. It ends when the Surface lands, when the renderer is lost and when the Surface unmounts. A copy that cannot draw never hides the element. The hold and the release each finish the `visibility`, `display` and `opacity` transitions they start.

The release puts back an inline property only while it still holds the hold's value, and `inert` or `aria-hidden` only if the page did not write it during the hold. So a page write made during the hold survives. Holds are counted per owner, and the element is released when the last lets go. A read of the element's computed style lifts the hold while it runs, and the copy ignores the transitions the hold causes. Rebuilding on them would never settle.

### Focus

A focused descendant is blurred before the hold reads the element's state, so what a `focusout` listener writes counts as the page's. It is focused again at the release if focus is still on the body. A copy rebuilt during the hold keeps the focus look: the follower builds one blurred copy, compares it with the focused one, and carries the differences into later copies. A build discards its work whenever focus moves between its slices, because its first slices would show one focus and the rest the other.

### Motion

The hold stops the element's running animations and transitions at the pose the scene's copy shows, and the release runs them on from there, so the landing matches the scene. With `refresh="live"` the copy follows the motion, so the hold leaves it running.

Each copy records every animation's time as its build begins (`elementCopyMotion.ts`), and the hold sets the animations to the times of the copy last drawn. After each draw that writes color, the stopped motion moves to that copy's times, which can be earlier. Four other ways land away from the scene:

- pausing the animations where they stand;
- working out the pose from when a copy was read;
- following uploads, because a landing can upload a copy it never draws;
- keeping copy history across sources, because each source counts its reads from 1.

An animation cancelled during the hold stays cancelled. One that a copy read at its end is finished where it stands, because `play()` would start it over.

### What stays reachable

The element's text is reachable once by selection and find-in-page. The copy's wrapper is inert, and the hold makes it reachable while the element is hidden. A copy of an element inside an inert ancestor stays inert.

The copy takes no input. Links, buttons, form fields, `summary`, embedded frames and media with controls are inert in it, because an edit there would be lost and a form could submit. A copied element with `tabindex` or `contenteditable` loses those attributes instead, so its text stays reachable. The cost is that a held button's label or a link's text is out of reach of find-in-page and select-all.

### Limits

- An open modal `<dialog>` or popover inside the element that is styled `visibility: visible` still shows over the copy, though it takes no input.
- The release cannot tell its own write from a page write of the same value at `important` priority.
- An ElementSurface inside a held element is refused with `placement-effect`.
- A copy rebuilt during a hold draws without the focus ring when a build was already pending as the hold blurred the element.

### What checks it

The `hold` cases of `gate:gpu` check landing, removal, renderer loss, focus and motion on both engines. `pageHold.test.ts`, `motionHold.test.ts` and `elementCopyMotion.test.ts` check the orders the gate cannot reach, and `gate:handoff-fidelity` compares the pixels. What stopping the motion costs per frame was not measured.
