# Decisions: a relayed press or a key on a select (#139)

What a press or a key does to a `<select>` in the scene, part of [#139](press.md#139).

A relayed press never changes a select's value by itself. Where the browser allows it, the press opens the browser's own picker over the select the user sees, and the user's choice sends the browser's own `input` and `change`. Before this, the relay stepped the value to the next option. A tap on the front of two overlapping cards then changed a choice nobody made (Chrome 159, 24 Dec 2026).

On the page a select opens its picker at the `mousedown`, so a prevented `pointerdown` or `mousedown` opens none, and a disabled select opens none. The relay follows this: it opens the picker at a mouse's down and once a touch lifts, after focus moves. A select enabled during the press stays shut. A press sent by calling `forwardPointer` opens none, because nothing says where the user sees the select.

The browser opens a picker at the select's own box, and parked content rests somewhere else. So `packages/core/src/pointer/selectPicker.ts` moves the parked host until the pressed point lies under the user's pointer, calls `showPicker()`, and keeps the host there until the picker closes. Chrome on Linux moves an open picker with its select, and closes it once the select is off screen (Chrome 158). Chrome on macOS and Firefox 162 leave it where it opened.

A focused select also opens its picker from the keyboard, with no script. Which keys do so differs. Space opens it in Chrome and in Safari's engine, Enter only in Chrome on Linux, and ArrowDown on macOS but not on Linux. So Munari keeps no list of keys and leaves the key's default action to the browser. At each `keydown` on a parked select it moves the host until the select's centre lies where the scene draws it. Chrome 158 on Linux, Chrome 159 on macOS and WebKit 27.2 all place the picker after that. So does Firefox 151, checked on three.js with snapDOM only. The host goes back once the picker closes, or once the key lifts or the focus moves with no picker open. Before this, HTML-in-canvas opened the picker at the parked place, and snapDOM opened none (Chrome 158).

The place comes from the mesh on screen, at the select's own point of the content. The last pressed point would be wrong once the card moves, and Tab leaves none. When several meshes draw one select, the mesh nearest the pointer counts. Each binding answers through the argument of `trackFocusModality`. Content the native route has lifted already stands where it is drawn, so it stays there.

A key that opens nothing changes nothing the user sees. With snapDOM it adds no capture. With HTML-in-canvas a key on a parked select costs one more paint of that content, or none when the key changes the value (Chrome 158). A key anywhere else costs one type check.

These limits hold:

- Safari has no `showPicker` on a select (WebKit 27.2 and iOS 26.2), and a relayed press opens nothing there. The select takes focus and keeps its value. In WebKit 27.2 the keyboard then opens its list.
- The picker opens at the select's own size, level with its page box. On a scaled or turned card it lines up with the drawn select only at the pressed point, or at the select's centre for a key.
- A picker styled with `appearance: base-select` closes at the release of the press that opened it (Chrome 158 on Linux).
- A press on an option of a listbox, a select with `multiple` or a `size` above 1, focuses the select and chooses nothing.
- On macOS, a native picker sends the page's select a second `pointerup` and `mouseup` after the click. In the scene the canvas gets them, and the relay sends none to the content (Chrome 159).
- Unmeasured: Chrome on Windows and Android, the Safari app on macOS, a select under an ancestor with `perspective`, and a visible Chrome on macOS while Munari's picker is open. Of that last one, only a click on the bent three.js card with snapDOM is checked: the picker opened over the select, and picking an option worked (24 Dec 2026).

`forwardSelect.test.ts` checks the rule. `probe:select-picker` presses a select by mouse and by emulated touch on overlapping and bent cards, on both bindings and both engines, and opens its picker by the space bar, after a press and after Tab. Its `FAULT=1` puts the host back while the picker is open, and fails on Linux.
