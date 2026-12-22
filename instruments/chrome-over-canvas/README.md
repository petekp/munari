# chrome-over-canvas

`npm run gate:chrome-over-canvas`: page UI painted above a
`pointerMode="surfaces"` canvas keeps its presses where it overlaps a
Surface, on the three.js binding and on `/gpu`.

The page (`main.tsx`) holds one Surface at rest in the scene and three
buttons: `overlap` is page UI above the Surface, `clear` is page UI above the
canvas with no Surface under it, and `content` is part of the Surface.

On each binding:

| Case | Button | Input |
|---|---|---|
| mouse rested on the button | `overlap` | a move, a frame, then a press |
| press with no earlier move | `overlap` | a press while the canvas is still clear |
| touch tap | `overlap` | a tap |
| press after a Surface click | `overlap` | a click in the content, then as the first case |
| button clear of the Surface (control) | `clear` | as the first case |
| click in the Surface content | `content` | a click that must count through the scene |

All input is trusted. A page button must hear the whole press, from
`pointerdown` to `click`, and the Surface must hear no press and no click. Before each page
button case, the same input goes to the same point on a second page with the
button hidden. The Surface must count it under `overlap` and not under
`clear`, which proves what is under the button.

Every case uses the HTML-in-canvas capture engine, with
`pointerRoute="relay"` so the canvas takes the pointer. snapDOM is not run: the
rule under test asks the browser what it paints at the pressed point, and
reads nothing from the capture engine.

The gate sends presses only. It does not send a wheel over page UI or check
which hover the content under it shows.

## Faults

`npm run gate:fault -- chrome-over-canvas three-canvas-always-topmost` and
`... gpu-canvas-always-topmost` serve that binding's pointer gate with the
canvas always counted topmost. The four `overlap` cases of that binding must
fail with the Surface taking the press, and every other case must pass.

## What it caught

The three.js `CanvasPointerGate` decided a press belonged to a mesh from a
raycast alone. A raycast answers in scene coordinates and knows nothing about
what the browser paints on top at the same point, so presses on a tuning panel
over a mesh were claimed and their clicks swallowed. Hover kept working, so
the buttons highlighted and would not activate (2026-08-23).
