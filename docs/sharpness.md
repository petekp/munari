# Sharpness

By default the canvas draws at the display's pixel ratio. On the root entry, each capture
matches the size its Surface is drawn at. On `/gpu`, it matches the size on the page, so
raise `resolution` for a Surface that `onFrame` enlarges.

A flat Surface at rest lines up with the display's pixels. On `/gpu` that is automatic at
its page position. Pass `pixelSnap` for any other pose.

## Finding why a Surface looks soft

On the root entry, `useSurfaceCaptureScale(surface?, part?)` returns how many texels
cover one CSS pixel of the content, as `[x, y]`, or `null` before the first capture. On
`/gpu`, call `textureRef.current.captureScale()` in `onFrame`.

```tsx
import { useSurfaceCaptureScale, useSurfaceDevicePixelRatio, type SurfaceHandle } from '@petepetrash/munari'

function CaptureScaleReadout({ surface }: { surface: SurfaceHandle }) {
  const scale = useSurfaceCaptureScale(surface)
  const deviceScale = useSurfaceDevicePixelRatio()
  return <output>{scale ? `${scale[0]} x ${scale[1]} at device scale ${deviceScale}` : 'no capture yet'}</output>
}
```

A Surface drawn at its page size is sharp when the scale equals the canvas's pixel ratio.
One drawn at twice that size needs twice the scale.

- When the scale is lower, check the `resolution` prop, the canvas's `dpr` and the limit of
  4096 pixels on a texture's edge.
- When the scale has just risen, the old capture shows enlarged until the next one is ready.
- When the scale stays right and the Surface is still soft, the cause is the draw: a pose off
  the pixel grid, or a material that filters the texture.

## Trading sharpness for frame time

On the root entry, `quality` on `SurfaceCanvas` draws fewer pixels than the screen has:

```tsx
import { SurfaceCanvas } from '@petepetrash/munari'

const medium = <SurfaceCanvas quality="medium" />
const custom = <SurfaceCanvas quality={{ renderScale: 0.6 }} />
```

`'high'` is the default and draws at the full pixel ratio. `'medium'` draws at 0.75 of it
and `'low'` at 0.5. `renderScale` sets the share yourself. The canvas does not go below one
pixel per CSS pixel, so on a screen with a pixel ratio of 1 every level is the same.

A lower level helps only when filling pixels is what takes the time, and it makes text in
the scene softer than text on the page. You can change it while the canvas runs.
[Decision #83](decisions/capture.md#83) has the measurements.

A `dpr` range, such as `dpr={[1, 2]}`, limits the result. A single `dpr` number fixes the
ratio, and `quality` then does nothing.
