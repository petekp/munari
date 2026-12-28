# Decisions: a relayed press on a slider (#139)

What a press does to an `<input type="range">` in the scene, part of [#139](press.md#139). On the native route the browser does this itself.

Browsers move a slider only for a press from the user, so `sliderPress.ts` sets the value of a relayed one:

- A mouse press beside the thumb brings the thumb to the pointer. One on the thumb does nothing until the mouse moves.
- A finger brings the thumb to it at contact, also after a prevented `pointerdown`.
- The slider follows its pointer past its own edges and past the card's, and stops at its ends.
- Each new value sends `input`. The end of the press sends one `change` if the value differs from the one it began with. For a mouse that comes between `mouseup` and `click`, and for a finger after `pointerup`.
- A cancelled press keeps its value and sends its `change`.
- A prevented `mousedown`, or a `pointerdown` prevented for a mouse, moves nothing. A prevented `mousemove` skips that move. A disabled slider stays still, and one disabled during a drag stops there.

The browser gives the pointer's place on the slider: the relay sends the slider one private event and reads its `offsetX` and `offsetY`. So a slider that is rotated, scaled or tilted by CSS needs no code of its own. On 19 sliders with different steps, limits, padding, directions, transforms and zooms, the value was the one Chrome 159 sets for the same press, at 23 places each.

Safari starts its own drag for an untrusted `mousedown` on a slider. The slider then took the real mouse until the release, and on `/gpu` the content heard a second `click`. So the relay cancels that event's default action after the last listener has run.

The code loads when a pointer first comes over a slider that hears the relay. A press made before it arrives takes effect when it does, unless a key or another press has followed.

## Touch

The browser keeps the page still while a finger drags along a slider, and its computed `touch-action` is `auto` all the same. So a relayed slider counts as `pan-y pinch-zoom` under [#131](press.md#131), and a vertical one as `pan-x pinch-zoom`. A finger that goes across the slider scrolls the page, and the slider keeps the value of the contact, as on the page.

That needs the `touchmove` listener of #131, which makes the browser ask script before each scroll it covers. A slider asks for it only while its card relays. On the native route the browser does this itself.

## The size of the thumb

No script can read a thumb's size, so the relay counts with 16 px, the size of Chrome's own. With a thumb of another size, the value is exact in the middle and at both ends. Near the ends the thumb's centre stands up to half the difference from the pointer: 4 px for a thumb of 24 px, and 12 px for one of 40 px. Safari's own thumb is 24 px on macOS 27.

Measuring the thumb was rejected. It needs a restyle of the app's own input during the press, which its observers and transitions would notice.

## Limits

- The `touchmove` listener starts with the first frame after a card begins to relay. Where two flat cards overlap, or page content covers a card, a card can begin at the contact itself. That finger sets the value and then scrolls the page.
- A card rolled a quarter turn in the scene keeps the page still for a finger across its slider, not along it, because the direction comes from the slider's `writing-mode`.
- A mouse press on a larger thumb, more than 8 px from its centre, moves it at once.
- A prevented `touchstart` or `touchmove` does not stop a relayed finger, because the content hears no touch events.
- A listener that stops `mousedown` from reaching the window leaves Safari its own drag.
- A slider with a `list` does not snap to its marks.
- The first press on a slider can wait for its code while the card lands on the page. The code then reads the slider in its new place, and can set the value to one of its ends.
- Physical touch screens, pens, Firefox, and a finger in Safari are unmeasured.

`forwardSlider.test.ts`, `touchAction.test.ts` and `surfaceTouchAction.test.ts` check this.
