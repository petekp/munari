# Capture engines

A capture engine turns your HTML into a texture. HTML-in-canvas is the default. It is
part of [Chrome 157 and later](https://developer.chrome.com/blog/html-in-canvas).
Enable snapDOM for another way to capture HTML, including in Safari and Firefox.
A capture engine supplies the picture. The browser must also support the renderer.

## Turn on snapDOM

```sh
npm install @zumer/snapdom
```

```ts
import { enableSnapdomCapture } from '@petepetrash/munari/snapdom'

enableSnapdomCapture()
```

Call it once, before the first `Surface` mounts. A browser with HTML-in-canvas keeps using
it. Pass `{ always: true }` to use snapDOM everywhere, for example to test it in Chrome.
The `engine` in a Surface's status names the engine in use: `"html-in-canvas"`, `"snapdom"`,
or `null` when none can run. Read the status with `useSurfaceStatus()` on three.js and with
`onStatusChange` on `/gpu`. On `/gpu` it can also be `"direct-media"`: for a single plain
`<img>` when no capture engine is available, and for a `<video>` when the installed engine is
not native or the browser lacks `moveBefore`. Under `direct-media`, an animated GIF or
animated SVG plays on the page and stands still in the scene, as with snapDOM.
[Decision #154](decisions/gpu.md#154) records the direct media contract.

## Which engine, and what it adds

| | HTML-in-canvas | snapDOM |
|---|---|---|
| Draws | the live element | a picture of a copy |
| With `live` | follows every paint | a Surface holds still in the scene; `useElementCapture` updates about 4 times a second |
| CSS animation, without `live` | pauses in the scene, then resumes | shows its first frame in the scene |
| Animated image, such as a GIF or an animated SVG | stands still in the scene, and plays with `live` | stands still in the scene, also with `live` |
| Text caret | the browser's own | drawn by Munari, except in email and number fields that hold text |
| Text selection | the browser's own | drawn by Munari, as often during a drag as the cost of a capture allows |
| Pointer input | the browser's own on a flat, uncovered Surface | relayed, so [hover needs its twin](authoring.md#pointer-and-focus-state-needs-attribute-twins) |
| Fractional borders and boxes | browser rendering | can round to whole CSS pixels ([platform #28](platform/snapdom.md#item-28)) |
| While a Surface changes size | captured every frame | the last capture, stretched until it settles |
| Input to texture (Knobs, Chrome 151, pixel ratio 2) | 12 ms | 37 ms, and up to 150 ms more while it is already capturing |

An `ElementSurface` or `useElementCapture` copy shows no caret or selection on snapDOM.

While a Surface is mounted, Munari loads snapDOM's captures in one empty, hidden `<iframe>`
beside `<body>`, which it replaces from time to time. Without it, Safari's memory would grow
with every capture ([decision #157](decisions/capture-pacing.md#157)). Content with a
`<canvas>` that keeps changing still adds to Safari's memory with each changed picture.

## When a capture updates

On the Three.js entry, both engines normally follow user input and the DOM changes
that answer it, layout, fonts, images and the end of a transition.

For a clock, animation loop, new props or data that arrives later, choose how to refresh.

- Pass `live` to follow everything on HTML-in-canvas. snapDOM ignores it on a Surface.
- On the root entry, call the function `useSurfaceRefresh()` returns after a single change. It works on both
  engines. Call it after drawing into a `<canvas>` in the content too.
- Pass `liveFallback="page"` with `live` to keep content that has to move, such as a video or
  a GIF, on the page under snapDOM:

```tsx
import { Surface } from '@petepetrash/munari'

function LiveClock({ time }: { time: string }) {
  return <Surface inScene live liveFallback="page"><time>{time}</time></Surface>
}
```

`/gpu` has a `refresh` prop instead. Its default, `"auto"`, observes changes to the content, and
`refresh="live"` matches `live`. Change `refreshKey` after drawing into a `<canvas>`, or
after any change under `refresh="manual"`. [Decision #64](decisions/capture-pacing.md#64) has the
reasons.

## Match the page on snapDOM

snapDOM draws through an SVG image, which rounds the lengths of boxes to whole CSS
pixels. A `1.5px` border draws at `1px`. Font sizes, letter spacing, line heights and SVG
strokes keep their fractions.

- For a thin line, use a whole pixel with lower opacity. `height: 1px; opacity: 0.25`
  looks the same as `height: 0.25px` and works everywhere.
- For a fractional stroke, draw it in SVG.
- Give other borders, padding and box sizes whole pixels.

In Safari, a capture that holds a `box-shadow`, a `text-shadow`, an SVG image or an iOS switch
takes one more copy, because Safari misplaces shadows without it
([platform #61](platform/webkit.md#item-61)). A `filter: drop-shadow()` still differs from the page
at 2x and 3x, so use `box-shadow` where you can.

## Faster typing on snapDOM

```ts
import { enableSnapdomCapture } from '@petepetrash/munari/snapdom'

enableSnapdomCapture({ isolatedTextInputs: 'input[data-munari-capture-region]' })
```

With this option, typing in a matching `input` captures only the input's box, not the
whole Surface. Use it on a field whose value changes nothing outside its own border
box: no layout, counter or `:has()` style, and nothing drawn over it. Munari falls back to
a full capture when it cannot redraw the box alone. The
[form page](../instruments/form-page/main.tsx) that our checks use turns it on for one field.
