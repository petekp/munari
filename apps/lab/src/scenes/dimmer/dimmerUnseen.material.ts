// Unseen material — draws nothing, for the card that holds the slider. The look's
// own material draws the slider, so its picture never waits for a capture.

import tgpu from 'typegpu'
import * as d from 'typegpu/data'
import { SurfaceFragmentIn, defineGpuMaterial } from '@petepetrash/munari-cli/author'

export default defineGpuMaterial({
  name: 'dimmer-unseen',
  shade: tgpu.fn([SurfaceFragmentIn], d.vec4f)(() => {
    'use gpu'
    return d.vec4f(0.0, 0.0, 0.0, 0.0)
  }),
})
