# Decisions: a relayed press or a key on a select (#139)

What a press or a key does to a `<select>` in the scene, part of [#139](press.md#139).

A relayed press never changes a select's value by itself. It opens the browser's own picker over the select the user sees, and the user's choice sends the browser's own `input` and `change`. As on the page, a prevented `pointerdown` or `mousedown` or a disabled select opens none. The picker opens at a mouse's down and once a touch lifts. A press made by calling `forwardPointer` opens none, because nothing says where the user sees the select.

The browser opens a picker at the select's own box, and parked content sits elsewhere. So `selectPicker.ts` moves the parked host until the pressed point lies under the pointer, calls `showPicker()`, and keeps the host there until the picker closes.

## Safari

Safari has no `showPicker` on a select (WebKit 27.2), and opens the picker only for a press the select itself gets from the user. So `selectUnderMouse.ts` moves the parked host under a mouse that hovers a select, before any press. The host then takes the browser's mouse events, and the canvas gets a copy of each for the relay. The browser's own `mousedown` keeps its default action only when the relayed press would open the picker. The host goes back once the mouse leaves and the picker is closed, or when the canvas is no longer what the user sees at the mouse.

Safari's list takes the release of the press that opens it ([platform.md item 57](../platform/webkit.md#item-57)). So that press ends on the canvas at the `mousedown`, with a `pointercancel` and then a move with no button held. Otherwise the next click on the page is lost.

This code loads at the first mouse move over a select, only where `showPicker` is missing.

## Keyboard

Which keys open a picker differs by browser and system, so Munari keeps no list and leaves the default action alone. At each `keydown` on a parked select, it moves the host so the select's centre lies where the scene draws it, and the browser places the picker there. The host goes back once the picker closes, or once the key lifts or the focus moves with no picker open. When several meshes draw one select, the one nearest the pointer counts.

## Limits

- On a scaled or turned card, the picker lines up only at the pressed point, or at the select's centre for a key.
- A picker with `appearance: base-select` closes at the release of the press that opened it.
- A press on an option of a listbox focuses the select and chooses nothing.
- On macOS, a native picker sends a second `pointerup` and `mouseup` after the click. The canvas gets them, and the content does not.
- In Safari, a tap opens nothing, and neither does a mouse press made before the code has loaded. The select takes focus, and the keyboard opens its list.
- In Safari on three.js, a mouse that reaches the select in one move and presses gets no list. The next press opens it.
- In Safari, page listeners hear untrusted copies of the mouse events over a select, aimed at the canvas. On `/gpu`, a light with `follow: 'pointer'` stays still meanwhile.
- In Safari, a select hears a `pointercancel` after the `mousedown` that opens its list.
- Windows, Android, and a select under an ancestor with `perspective` are unmeasured.

`forwardSelect.test.ts`, `selectUnderMouse.test.ts` and `probe:select-picker` check this. The probe runs WebKit with `WEBKIT=1`.
