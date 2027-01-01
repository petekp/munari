# The platform, as measured

Dated measurements of what browsers and the two capture engines do. Each item gives the finding, then the conditions and the probe that measured it, where one was kept. Measure again before you rely on an item in a new browser version.

Code and docs cite items as `platform.md #N`. Numbers never change. A new item takes the next free number, in the file for its topic, and gets a line below.

## [HTML-in-canvas capture](platform/capture.md)

- [1](platform/capture.md#item-1). The capability APIs are present under the flag; Chrome 158 has `texElementSubImage2D`
- [2](platform/capture.md#item-2). The compositor self-paints on DOM mutation
- [3](platform/capture.md#item-3). A mutation resolves into the captured buffer, one self-paint each
- [4](platform/capture.md#item-4). Compositor-animated root opacity can leave a stale capture
- [5](platform/capture.md#item-5). Idle sources cost no paints
- [6](platform/capture.md#item-6). Rescaling paints once for each density step crossed
- [7](platform/capture.md#item-7). A `mask-image` on any descendant blacks out the whole capture
- [8](platform/capture.md#item-8). Replay is position-aware: a capture at scale k lands at k× position and size
- [9](platform/capture.md#item-9). The capture is clipped to the drawn element's border box
- [10](platform/capture.md#item-10). Only immediate children of the canvas can be drawn
- [11](platform/capture.md#item-11). `@container` resolves against the parked subtree's own box; `@media` does not
- [12](platform/capture.md#item-12). A backing-store write clears the canvas, and the refill lands a frame late
- [17](platform/capture.md#item-17). `onpaint`'s `changedElements` names exactly the changed children
- [32](platform/capture.md#item-32). Native capture needs the canvas opt-in and a drawable source root
- [37](platform/capture.md#item-37). Chrome 157 exposes `drawElementImage` with no flag
- [40](platform/capture.md#item-40). A CSS-scaled image can come out one level apart in a capture and on the page
- [41](platform/capture.md#item-41). Chrome on Linux paints page text with LCD antialiasing, and a canvas copy cannot
- [42](platform/capture.md#item-42). A focused field's caret is a compositor layer, and content painted after it moves into an overlap layer
- [44](platform/capture.md#item-44). A capture sampled without sRGB decoding resamples like Chrome's CSS transform
- [45](platform/capture.md#item-45). A `clip-path` on a parked native capture canvas can blank its capture
- [55](platform/capture.md#item-55). A native capture lands on the page's pixels when its canvas snaps to its store
- [58](platform/capture.md#item-58). HTML-in-canvas does not capture popovers, modal dialogs or select pickers

## [Hit-testing and geometry of canvas children](platform/hit-testing.md)

- [18](platform/hit-testing.md#item-18). Canvas children are hit-testable but never painted, and the hit region is clipped to the canvas
- [19](platform/hit-testing.md#item-19). Hit-testing of a matrix3d child agrees with GL rasterization within 1.25px
- [20](platform/hit-testing.md#item-20). What a transform, `opacity` and `visibility` on the drawn root do to the capture
- [21](platform/hit-testing.md#item-21). Hit-testing clips to the canvas's transformed box, and canvas transforms are paint-free
- [33](platform/hit-testing.md#item-33). Chrome 154–156 hit-test canvas children only after `updateElementGeometry`
- [36](platform/hit-testing.md#item-36). On Chrome 157 and 158, a drawn child's `getBoundingClientRect` can be one float32 step off
- [60](platform/hit-testing.md#item-60). A canvas turned away with a hidden back face takes no hits, and its capture goes on

## [`texElementImage2D`](platform/texture-upload.md)

- [14](platform/texture-upload.md#item-14). `texElementImage2D` needed the element inside the uploading canvas
- [15](platform/texture-upload.md#item-15). `texElementImage2D` rasterized all children at one density
- [16](platform/texture-upload.md#item-16). `texElementImage2D` uploaded straight alpha by default

## [snapDOM](platform/snapdom.md)

- [22](platform/snapdom.md#item-22). snapDOM freezes a compositor-only animation; HTML-in-canvas captures it live
- [23](platform/snapdom.md#item-23). snapDOM reproduces flat fills exactly, and a real page to within glyph antialiasing
- [24](platform/snapdom.md#item-24). snapDOM draws a field's `::before` and `::after` from 3.11.1, and loses its placeholder's font
- [25](platform/snapdom.md#item-25). snapDOM's `width`/`height` stretch the element; `drawElementImage` keeps the canvas's ratio
- [26](platform/snapdom.md#item-26). A snapDOM capture can place a block 2px off, even with `reconcile: true`
- [27](platform/snapdom.md#item-27). A drag asks snapDOM for captures when no content changed
- [28](platform/snapdom.md#item-28). An SVG image lays out its HTML at one device pixel per CSS pixel
- [34](platform/snapdom.md#item-34). Neither engine taints its canvas; cross-origin content is left out
- [43](platform/snapdom.md#item-43). A parked host anywhere on screen moves the page content it overlaps into an overlap layer
- [48](platform/snapdom.md#item-48). Chrome rasterizes snapDOM's SVG, decoded as an image, one pixel away from the same markup painted inline
- [63](platform/snapdom.md#item-63). In Safari and Firefox, snapDOM draws its own slider in place of every `<input type="range">`
- [64](platform/snapdom.md#item-64). In Safari, snapDOM paints the picked color of an `<input type="color">` over the button's whole background

## [Safari and WebKit](platform/webkit.md)

- [29](platform/webkit.md#item-29). WebKit lacks `moveBefore`, returns undefined `overflowClipMargin`, and throws on an unknown ResizeObserver box
- [30](platform/webkit.md#item-30). snapDOM's `toCanvas` softens its result in WebKit
- [31](platform/webkit.md#item-31). Safari's frame-rate ceiling, and snapDOM's WebKit font pass
- [56](platform/webkit.md#item-56). iOS WebKit sends no click for a tap during which a clickable element appears
- [57](platform/webkit.md#item-57). In Safari on macOS a native menu takes the release of the press that opened it, and the press after a select's list has no `pointerdown`
- [59](platform/webkit.md#item-59). WebKit draws positioned HTML in a `foreignObject` without the scale or the offset of the SVG's `viewBox`
- [61](platform/webkit.md#item-61). WebKit misplaces the shadows inside an SVG image that it draws into a 2D canvas
- [62](platform/webkit.md#item-62). WebKit shows a see-through box's shadow through the box in a 2D canvas
- [66](platform/webkit.md#item-66). In Safari, a fragment shader with a loop costs about four times as much with four samples per pixel
- [67](platform/webkit.md#item-67). Safari keeps the whole address of everything a document loaded, `data:` addresses too, until that document goes

## [Chrome faults](platform/chrome-faults.md)

- [13](platform/chrome-faults.md#item-13). The DevTools screencast goes dark for about 250ms after a return handoff
- [35](platform/chrome-faults.md#item-35). Chrome's renderer crashes on `moveBefore` of fixed elements into a size container with a new `@font-face`
- [38](platform/chrome-faults.md#item-38). A clipped DevTools screenshot that captures beyond the viewport fires `loadingdone` for loaded fonts
- [39](platform/chrome-faults.md#item-39). Emulated device scale places boxes on whole CSS pixels; a real one places them on device pixels
- [46](platform/chrome-faults.md#item-46). Blink rounds each transformed element's layout offset on its own, before the transforms
- [47](platform/chrome-faults.md#item-47). Chrome paints three pixels of the logo's 'm' serif in one of two states, on the page and in a capture
- [49](platform/chrome-faults.md#item-49). Chrome over Metal does not repeat a multisampled WebGPU pass bit for bit
- [50](platform/chrome-faults.md#item-50). A Custom Highlight clips the glyph ink of each text fragment it touches; a selection alone does not
- [51](platform/chrome-faults.md#item-51). A `will-change: transform` or paint-contained element paints its content at its position rounded to a device pixel
- [65](platform/chrome-faults.md#item-65). Chrome's scroll anchoring can follow an animated `transform`

## [Chrome's GPU raster, uploads and timers](platform/gpu-raster.md)

- [52](platform/gpu-raster.md#item-52). Under Skia Graphite, a shape drawn as a path changes the antialiased edges of other content in its GPU raster tile
- [53](platform/gpu-raster.md#item-53). No one 2D canvas storage uploads into WebGPU cheaply on both a software and a hardware adapter
- [54](platform/gpu-raster.md#item-54). Chrome's GPU timers measure only the passes that ask for them
