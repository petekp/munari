# Decisions: section reveals on `/gpu`

Code cites each rule as `decisions.md #N`; the [index](../decisions.md) maps every number to its file.

<a id="108"></a>

## #108 — A section's Surfaces enter on one frame, and a keyed section can keep what it replaces

`SurfaceReveal` groups the first color draws of the visible Surfaces inside one `/gpu` `SurfaceCanvas`. The renderer admits the section when they can all draw color in one submission and the landing law lands them all on it (#111). The section's HTML appears with that submission.

- Offscreen page slots and native fallbacks do not hold the group. A Surface with no page slot holds it until it draws or the deadline passes. Moving a page slot outside its section releases the wait.
- The deadline is `maxWaitMs`, 1500 ms by default. At the deadline, or when focus enters, the page content shows.
- A reveal nested in one still waiting joins it. One mounted after its outer reveal opened waits for its own Surfaces.
- A released section opens on the next submission, with or without Surfaces of its own. Without a renderer it opens on the second animation frame, and when the renderer ends it opens at once.

A section takes one of three entries, which differ only in what the page shows before the first scene frame:

- By default the HTML stays hidden until the renderer admits the section, so the first frame that shows any of it shows the settled view.
- `maxWaitMs={0}` shows the HTML at once, for content that must be readable immediately. Each Surface shows its page look until its own first scene frame.
- `keepPrevious` with a `contentKey` keeps the previous content on screen, inert, for content whose blank wait would be visible, such as a tab panel. The submission that admits the new content withholds the previous content's draws, and the previous content hides in the same task. No frame shows both or neither. The deadline only releases the section: the new HTML stays hidden until that submission, because the previous content covers the wait.

A new `contentKey` mounts new content, as a React `key` change would. The root is a one-cell grid that both contents share, and its grid is inline, so layout goes on an element inside the section. A key change while a content waits discards the waiting one, and a change back to the content on screen starts no reveal. The previous content leaves at once when focus is inside it, without a canvas, with `maxWaitMs={0}`, or when it joined an outer reveal.

`SurfaceReveal.test.tsx`, `surfaceRevealSection.test.ts` and `gate:stress-page` check this. `probe:materials-entry`, run by hand, records each entry on both engines.
