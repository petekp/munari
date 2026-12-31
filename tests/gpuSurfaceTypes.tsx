import { Surface, SurfaceCanvas, edgeLight, pageShadow, type MaterialManifest } from '@petepetrash/munari/gpu'

;<SurfaceCanvas>
  <Surface.Root>
    <Surface.HTML><button data-munari-anchor="volume" /></Surface.HTML>
    <Surface.View />
    <Surface.View from="volume" through="mute" fit="cover" />
  </Surface.Root>
</SurfaceCanvas>
// @ts-expect-error A range needs a start.
;<Surface.View through="mute" />
// @ts-expect-error A view has no children of its own.
;<Surface.View><button /></Surface.View>

declare const lensManifest: MaterialManifest<{ readonly tint: number; readonly box: readonly [number, number, number, number] }>
declare const tintManifest: MaterialManifest<{ readonly tint: number }>
;<Surface.Prewarm surfaces={[{ material: lensManifest, effects: [pageShadow()] }, { material: tintManifest, motion: 'bends' }, { finish: { roughness: 0.4 }, effects: [edgeLight()] }, {}]} />
// @ts-expect-error Uniform values choose no pipeline.
;<Surface.Prewarm surfaces={[{ material: tintManifest, uniforms: { tint: 1 } }]} />
