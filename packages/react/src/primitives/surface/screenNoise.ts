// Screen noise — a value from 0 to 1 for each canvas pixel, for dithering
// smooth light. It is interleaved gradient noise (Jimenez, 2014) and holds
// still from frame to frame.
//
// The compiled finishes use its twin, `screenNoise` in
// packages/cli/src/finishReliefAuthor.ts.

import type { Node } from 'three/webgpu'
import { dot, fract, screenCoordinate, vec2 } from 'three/tsl'

export const screenNoise = (): Node<'float'> =>
  fract(fract(dot(screenCoordinate.xy.floor(), vec2(0.06711056, 0.00583715))).mul(52.9829189))
