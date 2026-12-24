# Decisions: a relayed press on a select (#139)

What a press does to a `<select>`, part of [#139](press.md#139).

A relayed press never changes a select's value by itself. Where the browser allows it, the press opens the browser's own picker over the select the user sees, and the user's choice sends the browser's own `input` and `change`. Before this, the relay stepped the value to the next option. A tap on the front of two overlapping cards then changed a choice nobody made (Chrome 159, 24 Dec 2026).

On the page a select opens its picker at the `mousedown`, so a prevented `pointerdown` or `mousedown` opens none, and a disabled select opens none. The relay follows this: it opens the picker at a mouse's down and once a touch lifts, after focus moves. A select enabled during the press stays shut. A press sent by calling `forwardPointer` opens none, because nothing says where the user sees the select.

The browser opens a picker at the select's own box, and parked content rests somewhere else. So `packages/core/src/pointer/selectPicker.ts` moves the parked host until the pressed point lies under the user's pointer, calls `showPicker()`, and keeps the host there until the picker closes. Chrome on Linux moves an open picker with its select, and closes it once the select is off screen (Chrome 158). Chrome on macOS and Firefox 162 leave it where it opened.

These limits hold:

- Safari has no `showPicker` on a select (WebKit 27.2 and iOS 26.2), and a relayed press opens nothing there. The select takes focus and keeps its value.
- The picker opens at the select's own size, level with its page box. On a scaled or turned card it lines up with the drawn select only at the pressed point.
- A picker styled with `appearance: base-select` closes at the release of the press that opened it (Chrome 158 on Linux).
- A press on an option of a listbox, a select with `multiple` or a `size` above 1, focuses the select and chooses nothing.
- The content parks again once the picker closes, so a picker the keyboard then opens on the focused select stands at the parked place.
- On macOS, a native picker sends the page's select a second `pointerup` and `mouseup` after the click. In the scene the canvas gets them, and the relay sends none to the content (Chrome 159).
- Unmeasured: Chrome on Windows and Android, the Safari app on macOS, a select under an ancestor with `perspective`, and a visible Chrome on macOS while Munari's picker is open.

`forwardSelect.test.ts` checks the rule. `probe:select-picker` presses a select by mouse and by emulated touch on overlapping and bent cards, on both bindings and both engines. Its `FAULT=1` puts the host back while the picker is open, and fails on Linux.
