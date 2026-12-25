# Focus and spatial navigation

`FocusScene` gives a root-entry scene keyboard focus: Tab moves between Surfaces, arrow
keys move in the direction pressed, and the camera is asked to bring the focused object
into view. The [Workspace demo](../apps/lab/src/scenes/workspace/Workspace.tsx) uses all
of it.

## The model

Put `FocusScene` inside `SurfaceCanvas`. Wrap each object that should take focus in a
`FocusGroup` with an `id`. A group can hold:

- A Surface. Its HTML controls keep their own focus, text editing and form behavior.
- A `Dial`, a control drawn only in the scene. An invisible DOM slider takes its focus.

Focus is at one of four levels:

| Level | What has focus |
| --- | --- |
| `page` | something outside the scene |
| `scene` | the canvas |
| `unit` | a whole group: the Surface's root, or the slider of a group with only a `Dial` |
| `interior` | a control inside a group |

The Surface's root carries `data-focus="unit"` or `data-focus="interior"`. It carries
`data-engaged` after the reader commits to the group with Enter or F2.

## Tab model

| Key | What it does |
| --- | --- |
| Tab into the canvas | Focuses the first control of the entry group |
| Tab, Shift+Tab | Moves through a group's controls, then on to the next or previous group |
| Enter or F2 on a unit | Engages the group and focuses its last used control, or its first |
| Enter in a control | Does what the control does |
| Escape in a group that is not engaged | Focuses the unit |
| Escape in an engaged group | Releases it, and focuses the unit when a control had focus |
| Escape on a unit | Focuses the canvas |
| Escape on the canvas | Moves nothing, and sends an event your app can use |

Tab stays inside an engaged group until Escape. Tab from the last group goes to the first.

`initialFocus` names the entry group. Without it, the entry group is the fully visible one
nearest the centre of the viewport.

## Ordering and focus memory

`order` on `FocusGroup` sets the group's place in the Tab order. Groups without one follow
their reading order on screen. Within a group, Surfaces come before Dials.

A group remembers which control had focus. It skips one that has since been removed,
disabled or hidden. Escape from a control clears the memory.

## Directional navigation

At the scene and unit levels, an arrow key moves to the nearest group in that direction
on screen. The opposite arrow goes back the way you came. A control inside a group, and an
engaged group, keep the arrow keys for themselves. So does a focused `Dial`, even when it
is the whole group: use Tab to leave it. Alt, Ctrl and Meta combinations are left alone.

### No-candidate ladder

When no group lies in that direction, Munari asks the policy you registered with
`useFocusNavPolicy` whether the camera can move that way. If it can, the policy moves the
view and focus stays. Without a policy, the key does nothing.

## Proxy contract

Each `Dial` in a group has a DOM slider beside the canvas, with zero opacity and no pointer
events. It exposes the `focusLabel`, the value and its range, and `valueText`. Arrow keys
turn the dial by one detent. Home and End go to the ends.

The slider's box follows the dial on screen when focus changes. If your code moves the
camera or the dial, call `syncProxyRects()` from `useFocusScene()` once it stops.

## Camera integration

These hooks work inside `FocusScene`:

| API | Use |
| --- | --- |
| `onFocusChange` prop, `useFocusSceneEvents(handler)` | Hear each focus change, its cause and the object. It cannot be cancelled |
| `useFocusReframe(handler)` | Bring a focused object into view |
| `useFocusNavPolicy(policy)` | Move the view when an arrow key finds no group |
| `useFocusScene()` | Call `focusUnit(groupId)` or `syncProxyRects()` |

### Reframe bridge

Munari asks for a reframe when a focused object is less than half visible and does not
cover the centre of the viewport. A pointer press never asks. Without a
`useFocusReframe` handler, Munari moves a perspective camera itself, by at most one
viewport.

[`FocusOrbitRig`](../registry/focus-orbit/README.md) is a camera rig you can copy. It
works with OrbitControls and respects reduced motion.

## Surface markup and focus indication

- Do not use a positive `tabindex` in Surface content.
- Keep one radio checked in each group.
- An editor nested in another editor needs its own `tabindex` to be a Tab stop.
- Style `data-focus` and `data-engaged` on the root itself, as in `.panel[data-focus]`. Use
  an outline, color or shadow. A border or padding change moves the layout.
- Write focus rings as
  `:is(:focus-visible, [data-focus-visible]):not([data-pointer-focus])`
  ([authoring](authoring.md#pointer-and-focus-state-needs-attribute-twins)).

Screen reader exploration on phones has not been tested.
