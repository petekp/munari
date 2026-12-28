import { Surface, SurfaceCanvas } from '@petepetrash/munari/gpu'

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
