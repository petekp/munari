import { describe, expect, it } from 'vitest'

import { replayPlacement, type ReplayCut } from '@munari/core'

type Measured = { readonly origin: number; readonly far: number }
type Case = readonly [string, ReplayCut, readonly [number, number], readonly [Measured, Measured]]

const MEASURED_TEXELS = 0.02

const PROBED: readonly Case[] = [
  ['box 111.5 × 61.5 at device scale 1', { store: [112, 62], canvas: [111.5, 61.5], pad: [0, 0], corner: [0, 0], deviceScale: 1 }, [111.5, 61.5], [{ origin: 0, far: 111.5 }, { origin: 0, far: 61.499 }]],
  ['box 110 × 62 at device scale 1.25', { store: [138, 78], canvas: [110, 62], pad: [0, 0], corner: [0, 0], deviceScale: 1.25 }, [110, 62], [{ origin: 0, far: 137.5 }, { origin: -0.004, far: 77.501 }]],
  ['box 111.25 × 61.25 at device scale 2', { store: [223, 123], canvas: [111.25, 61.25], pad: [0, 0], corner: [0, 0], deviceScale: 2 }, [111.25, 61.25], [{ origin: 0, far: 222.5 }, { origin: 0, far: 122.501 }]],
  ['held×0.9 111 × 61 at device scale 1.75', { store: [175, 96], canvas: [111, 61], pad: [0, 0], corner: [0, 0], deviceScale: 1.75 }, [111, 61], [{ origin: -0.003, far: 175.001 }, { origin: 0, far: 96.001 }]],
  ['box+0.5dp 111.5 × 61.5 at device scale 1', { store: [112, 62], canvas: [111.5, 61.5], pad: [0, 0], corner: [0.5, 0.5], deviceScale: 1 }, [111.5, 61.5], [{ origin: 0, far: 112 }, { origin: -0.001, far: 62.001 }]],
  ['box+0.25dp 111 × 61 at device scale 1.25', { store: [139, 76], canvas: [111, 61], pad: [0, 0], corner: [0.25, 0.25], deviceScale: 1.25 }, [111, 61], [{ origin: -0.001, far: 139 }, { origin: -0.002, far: 75.998 }]],
  ['padded 111.25 × 61.25 at device scale 1', { store: [119, 69], canvas: [119.268018, 69.282787], pad: [4.009009, 4.016393], corner: [0, 0], deviceScale: 1 }, [111.25, 61.25], [{ origin: 4, far: 115.25 }, { origin: 4, far: 65.251 }]],
  ['padded 111.25 × 61.25 at device scale 1.75', { store: [203, 115], canvas: [115.814103, 65.829439], pad: [2.282051, 2.28972], corner: [0, 0], deviceScale: 1.75 }, [111.25, 61.25], [{ origin: 3.999, far: 198.687 }, { origin: 3.995, far: 111.181 }]],
  ['padded 111.75 × 61.75 at device scale 2', { store: [232, 132], canvas: [115.741071, 65.733871], pad: [1.995536, 1.991935], corner: [0, 0], deviceScale: 2 }, [111.75, 61.75], [{ origin: 4.008, far: 228.022 }, { origin: 4.017, far: 128.03 }]],
  ['parked 111.25 × 61.25 at device scale 1', { store: [119, 69], canvas: [119.268018, 69.282787], pad: [4.009009, 4.016393], corner: [1395.990991, 1067.983607], deviceScale: 1 }, [111.25, 61.25], [{ origin: 4, far: 115.25 }, { origin: 4, far: 65.251 }]],
  ['parked 111.5 × 61.5 at device scale 1', { store: [120, 70], canvas: [119.464286, 69.435484], pad: [3.982143, 3.967742], corner: [1396.017857, 1296.032258], deviceScale: 1 }, [111.5, 61.5], [{ origin: 4.03, far: 116.028 }, { origin: 4.032, far: 66.048 }]],
  ['parked 110 × 62 at device scale 1.25', { store: [146, 86], canvas: [116.376812, 68.358974], pad: [3.188406, 3.179487], corner: [1311.014493, 1051.025641], deviceScale: 1.25 }, [110, 62], [{ origin: 4.016, far: 142.019 }, { origin: 4.027, far: 82.038 }]],
  ['parked 111.75 × 61.75 at device scale 1.75', { store: [204, 116], canvas: [116.311224, 66.324074], pad: [2.280612, 2.287037], corner: [2446.008929, 2669.997685], deviceScale: 1.75 }, [111.75, 61.75], [{ origin: 3.999, far: 199.561 }, { origin: 3.995, far: 112.056 }]],
  ['capture parked 110 × 62 at device scale 1.75', { store: [201, 117], canvas: [114.571429, 66.571429], pad: [2.285714, 2.285714], corner: [619, 2005], deviceScale: 1.75 }, [110, 62], [{ origin: 3.999, far: 196.499 }, { origin: 3.995, far: 112.493 }]],
  ['held×1.1 parked 112 × 60 at device scale 1.25', { store: [162, 91], canvas: [117.818182, 65.783133], pad: [2.909091, 2.891566], corner: [1311.363636, 671.385542], deviceScale: 1.25 }, [112, 60], [{ origin: 4.398, far: 158.406 }, { origin: 4.429, far: 87.436 }]],
  ['held×0.9 parked 111.5 × 61.5 at device scale 2', { store: [209, 119], canvas: [115.937811, 65.932432], pad: [2.218905, 2.216216], corner: [1403.562189, 3507.567568], deviceScale: 2 }, [111.5, 61.5], [{ origin: 3.605, far: 204.605 }, { origin: 3.609, far: 114.614 }]],
]

describe('replayPlacement against probe:native-pitch (Apple M2, Chrome 159.0.8154.110)', () => {
  it.each(PROBED)('puts the box where Chrome replayed it: %s', (_name, cut, box, measured) => {
    const placed = replayPlacement(cut)
    for (const axis of [0, 1] as const) {
      expect(Math.abs(placed.origin[axis] - measured[axis].origin)).toBeLessThanOrEqual(MEASURED_TEXELS)
      expect(Math.abs(placed.origin[axis] + placed.pitch[axis] * box[axis] - measured[axis].far)).toBeLessThanOrEqual(MEASURED_TEXELS)
    }
  })
})
