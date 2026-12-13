# Sharpness by default

The canvas uses the display's native pixel ratio, and capture density follows the
rendered size on each axis. Stationary, flat HTML meshes align their rendered pixels
to the display grid. Their animation state and DOM layout remain unchanged. Moving
or warped content keeps its continuous pose. Explicit `dpr` or `resolution` limits
remain available when you choose a rendering budget; large textures still obey the
4096-pixel edge limit.

## Finding why a Surface looks soft

`useSurfaceCaptureScale(surface?, part?)` returns the scale a Surface's
capture is rasterized at: how many texture texels cover one CSS pixel of its
content, as `[x, y]`. It is `null` until the part has a source, and it
re-renders only when the capture is cut at a new scale, not on each paint. On
`/gpu`, `textureRef.current.captureScale()` reads the same value; call it in
`onFrame`.

```tsx
import { useSurfaceCaptureScale, useSurfaceDevicePixelRatio, type SurfaceHandle } from '@petepetrash/munari'

function CaptureScaleReadout({ surface }: { surface: SurfaceHandle }) {
  const scale = useSurfaceCaptureScale(surface)
  const deviceScale = useSurfaceDevicePixelRatio()
  return <output>{scale ? `${scale[0]} x ${scale[1]} at device scale ${deviceScale}` : 'no capture yet'}</output>
}
```

A Surface drawn 1:1 over its page box is sharp when its capture scale equals
the canvas's pixel ratio: `useSurfaceDevicePixelRatio()` at the default
`quality`, and a share of it at a lower level (below). A Surface drawn larger
or smaller needs that ratio times its on-screen scale.

- Below that, the scene enlarges a low-resolution capture. Check the
  `resolution` prop, the canvas's `dpr`, and the 4096-pixel edge limit.
- At that scale but still soft, the blur comes from the draw: a pose off the
  pixel grid, or a material that filters the texture.
- After the scale rises, the texture holds the old capture enlarged until the
  next capture lands.

## Trading sharpness for frame time

`quality` on `SurfaceCanvas` draws fewer pixels than the screen has:

```tsx
<SurfaceCanvas quality="medium" />
<SurfaceCanvas quality={{ renderScale: 0.6 }} />
```

Each level is a share of the native pixel ratio: `high` 1 (the default),
`medium` 0.75 and `low` 0.5. `renderScale` sets the share directly, in
(0, 1]. The canvas never draws below one pixel per CSS pixel, unless the
screen itself has fewer.

| Native ratio | high | medium | low |
|---|---|---|---|
| 1 | 1 | 1 | 1 |
| 1.5 | 1.5 | 1.125 | 1 |
| 2 | 2 | 1.5 | 1 |
| 3 | 3 | 2.25 | 1.5 |

Frame time follows the number of pixels drawn when the canvas is fill-bound.
On a full-screen page of 12 glass cards at ratio 2, `medium` took 54% of
`high`'s frame time and `low` 28% (median of 3 rounds; one `medium` round
reached 110%). A scene limited by other work saves less: the workspace scene
saved 12% at `medium`.
Below `high`, text in the scene is softer than the same text on the page.

Changing `quality` resizes the drawing buffer without remounting the canvas.
`'auto'` captures that match the canvas rasterize again at the new ratio on
the next frame. A Surface placed in perspective follows after the scene draws
about 20 frames. A `dpr` range clamps the result, so `dpr={[1, 2]}` caps
every level at 2, and on a 3x screen `medium` (2.25, clamped to 2) then draws
the same as `high`. A numeric `dpr` fixes the ratio, and
`quality` then has no effect.

Munari does not choose a level for you. The rule and its measurements are
[decision #83](decisions/capture.md#83).
