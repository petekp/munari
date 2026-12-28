# Decisions: a relayed press or a key on a select, or on a field with buttons of its own (#139)

What a press or a key does in the scene to a `<select>`, and to a search, number, date or time field, part of [#139](press.md#139).

A relayed press never changes a select's value by itself. It opens the browser's own picker over the select the user sees, and the user's choice sends the browser's own `input` and `change`. As on the page, a prevented `pointerdown` or `mousedown` or a disabled select opens none. The picker opens at a mouse's down and once a touch lifts. A press made by calling `forwardPointer` opens none, because nothing says where the user sees the select.

The browser opens a picker at the select's own box, and parked content sits elsewhere. So `selectPicker.ts` moves the parked host until the pressed point lies under the pointer, calls `showPicker()`, and keeps the host there until the picker closes.

With `pointerMode="surfaces"`, the browser can aim the first hover move at the page while the Three.js canvas is transparent to input. If the canvas wins the hit test, the gate sends that move through the scene and stops it from reaching the underlying page. A `pointerover` only updates hit testing. Controls above the canvas and pointers captured by the page keep their moves.

## Safari

Safari has no `showPicker` on a select (WebKit 27.2), and opens the picker only for a press the select itself gets from the user. So `selectUnderMouse.ts` moves the parked host under a mouse that hovers a select, before any press. The host then takes the browser's mouse events, and the canvas gets a copy of each for the relay. The browser's own `mousedown` keeps its default action only when the relayed press would open the picker. The host goes back once the mouse leaves and the picker is closed, or when the canvas is no longer what the user sees at the mouse.

Safari's list takes the release of the press that opens it ([platform.md item 57](../platform/webkit.md#item-57)). So that press ends on the canvas at the `mousedown`, with a `pointercancel` and then a move with no button held. Otherwise the next click on the page is lost.

When the live content enters capture, both bindings start loading the mouse helper for the fields below and, where `showPicker` is missing, single selects. Waiting for the first hover to start loading can miss the press immediately after that move. Hover still starts the load for controls added later.

## Fields with buttons of their own

The clear button of a search field, the arrows of a number field and the icon of a date, time, month, week or date-with-time field belong to the browser’s shadow tree. A click relayed to the input misses them. When the mouse hovers such a field, Munari positions the live control under the pointer. It also causes one layout, because Chrome gives a control that moved under a still mouse its hover only then, and those buttons need the hover. The browser handles the press and click, and the field stays in place until the release, also when the mouse moves meanwhile. The canvas still receives movement while no button is held, so it can track where the pointer goes. Those copies are untrusted, and both bindings take them in every browser. Without them, `/gpu` lost the next click on the card beside the field (measured 2026-12-27, Chrome 159). A press that began on the field stays with the content until its click, so an ancestor that captures the pointer hears the moves and the release. A read-only or disabled field stays parked, and so does an empty search field, which has no button.

A tap on a date or time field opens its picker after the `click`, wherever the finger lands on the field, because no script can read where the browser draws the icon. A prevented `click` opens none. The field stands under the pointer during every relayed click on it or on its label, because Safari opens a picker for a script's click too, at the field's own box. That click names the pointer's place on the page, where the field is at that moment.

The snapDOM copy cannot take focus. Munari gives the copy of a search field a scoped `::-webkit-search-cancel-button` rule when the live field has focus or hover. Rules from readable stylesheets can hide or restyle it. [The control probe](../../instruments/api-instance/README.md#native-form-controls) checks both the pixels and the native clear action.

Chrome [paints a native hover stroke](https://github.com/chromium/chromium/blob/main/ui/native_theme/native_theme_base.cc#L953-L1012) without changing the computed border color. For the stock light and dark search fields, the detached snapDOM copy draws that rounded border and fill in its background. It keeps the input's border width so the text and clear button stay in place. Forced colors and other border styles keep their own paint.

On both engines, the Three.js stylesheet isolates the native search field’s inner text container. This keeps the focused outline consistent when an empty field has a caret instead of a selection.

## Keyboard

Which keys open a picker differs by browser and system, so Munari keeps no list and leaves the default action alone. At each `keydown` on a parked select, date or time field, it moves the host so the control's centre lies where the scene draws it, and the browser places the picker there. The host goes back once the picker closes, or once the key lifts or the focus moves with no picker open. When several meshes draw one control, the one nearest the pointer counts.

## Limits

- The browser’s buttons inside a field need a mouse hover before the press. Touch has no such hover, so a finger reaches no clear button and no number arrow. On `/gpu` a press in the instant the mouse arrives only focuses the field.
- A press on a field that stands under the mouse reaches no handler on the scene's mesh, such as `onPointerDown`.
- A finger anywhere on a date or time field opens the picker. On the page in desktop Chrome, only the icon does.
- The snapDOM copy applies matching search-button declarations in stylesheet order. It cannot read every cross-origin sheet or reproduce the full CSS cascade.
- On a scaled or turned card, the picker lines up only at the pressed point, or at the control's centre for a key.
- A picker with `appearance: base-select` closes at the release of the press that opened it.
- A press on an option of a listbox focuses the select and chooses nothing.
- On macOS, a native picker sends a second `pointerup` and `mouseup` after the click. The canvas gets them, and the content does not.
- In Safari, a tap on a select opens nothing, and neither does a mouse press made before the code has loaded. The select takes focus, and the keyboard opens its list.
- Page listeners hear untrusted copies of the mouse events over a filled search field or a number, date or time field, and in Safari over a select, aimed at the canvas. On `/gpu`, a light with `follow: 'pointer'` stays still meanwhile.
- In Safari, a select hears a `pointercancel` after the `mousedown` that opens its list.
- Windows, Android, and a select under an ancestor with `perspective` are unmeasured.

`forwardSelect.test.ts`, `selectUnderMouse.test.ts` and `probe:select-picker` check this. The probe runs WebKit with `WEBKIT=1`.
