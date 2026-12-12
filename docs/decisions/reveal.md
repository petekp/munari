# Section reveals on `/gpu`

<a id="108"></a>

## #108 — A section's Surfaces enter on one frame, and a keyed section can keep what it replaces

On `/gpu`, `SurfaceReveal` groups the initial color draws of visible Surfaces inside one `SurfaceCanvas`. The renderer admits a section when its visible scene-bound members can all encode their color draws in the same submission and the landing law lands them all on it (#111). Write-free preparation can continue while the section waits. The retained HTML appears with that submission. Adjacent sections can appear on different frames. For DOM-aligned controls the page slot determines visibility. Offscreen slots and native fallbacks do not block the group. A Surface with no page slot waits for its draw or the deadline. Moving a page slot outside its section releases the wait. Focus and the section’s wait limit release the available page content. A reveal nested in one that is still waiting joins that reveal. A reveal mounted after its outer reveal opened waits for its own Surfaces.

A released section opens from the next render submission, which admits it as it stands, with or without Surfaces of its own. Under `frameloop="manual"` that is the next step. Without a renderer the canvas draws nothing, and a released section opens on the second animation frame. When the renderer ends, every released section opens at once.

A section takes one of three entries. They differ only in what the page shows before the new section's first scene frame.

- By default the section's HTML is hidden until the renderer admits the section, and its Surfaces appear on that frame.
- `maxWaitMs={0}` shows the HTML at once. Each Surface shows its page look until its own first scene frame.
- `keepPrevious` with a `contentKey` keeps the content shown under the previous key on screen, inert, until the new content's section is admitted. The submission that admits it withholds every draw of the previous content, which then hides in the same task. The new HTML stays hidden past the deadline until that submission, because the content on screen already covers the wait. No frame shows both contents, and none shows neither.

A new `contentKey` mounts new content, as a React `key` change would, in every entry. The root is a one-cell grid, and each content is an element in that cell, so both contents share one box and the entry can change without a remount. The grid is set inline, so a class on the section cannot change it. Layout for the content goes on an element inside the section. A key change while a content still waits discards the waiting content and keeps the one on screen. A change back to the key on screen keeps that content and starts no reveal. Focus inside the content on screen drops it at once, because inert content cannot hold focus. Without a canvas, or with `maxWaitMs={0}`, `keepPrevious` has nothing to wait for, so the previous content leaves at once. Content that joined a waiting outer reveal has no draws of its own to withhold, so it is not kept either.

The default makes the page show the settled view on the first frame that shows any of the new section. On gpu-studio's materials tab without a reveal, the three finish cards each showed a look that was neither the page's nor the scene's for 2 page frames on every switch (probe:materials-entry, 2026-12-09). `keepPrevious` was added for content whose blank wait is visible, such as a tab panel, and `maxWaitMs={0}` for content that must be readable at once. `probe:materials-entry` records each entry on both capture engines, with a cold switch, a warm one and a switch straight back, and fails each entry's deliberate fault.
