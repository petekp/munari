# select-picker

Local probe: what a relayed press or a key on a `<select>` does (decisions.md #139).
`npm run probe:select-picker` presses the front card's select by mouse and by
emulated touch, on a `/gpu` page and a three.js page, with HTML-in-canvas and
with snapDOM. One layout overlaps two cards, with the front card first in the
DOM. The other bends one card sideways, so its select is drawn 60 px from its
box. The value must stay, and the browser's picker must open with the select
standing where the scene draws it.

It also opens the picker by the space bar, once on a select a press focused and
once on a select Tab focused with no press. The same must hold.

Chrome on Linux moves an open picker with its select, and closes it when the
select goes off screen. So the select must stand there, with the picker open,
until the picker closes. Headless Chrome on macOS closes the picker by itself,
so there the probe skips this part and says so. On macOS run it with
`HEADED=1`, which opens a visible browser, or run it on Linux.

Safari gives a page no way to open the picker, so there the select stands under
the mouse before the press. `WEBKIT=1` checks that in Playwright's WebKit, with
snapDOM and the mouse. It needs `npx playwright-core install webkit` once. More
cases move the card under a still mouse, and bring part of the page over the
select, which must then get the click. Headless WebKit closes no picker, so what
happens at the close is not checked. The Safari app was measured apart from
this probe (decisions/select.md).

`FAULT=1` puts the content back while the picker is open. It must fail
wherever that part runs. With `WEBKIT=1` it keeps the mouse events from the
canvas instead, and must fail there too. `ONLY=<regular expression>` picks cases by name, such
as `ONLY='three bent'`. The opening comment in [run.mjs](run.mjs) explains the
method and its limits.
