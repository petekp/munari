import { describe, expect, it } from 'vitest'
import { ART_MAX_LAYERS, artGlow, generateArt, knobsValues } from './knobsLaw'

describe('the turn of each layer', () => {
  it('a turn of the layers dial leaves every layer and light already there at its angle', () => {
    const drift = 60
    const cornerAngles = (layers: number) =>
      generateArt({ ...knobsValues, mirror: false, layers }, drift).layers.map((layer) => {
        const [x = NaN, y = NaN] = (layer.points.split(' ')[0] ?? '').split(',').map(Number)
        return Math.atan2(y, x)
      })
    const lightAngles = (layers: number) => artGlow({ ...knobsValues, layers }, drift).map((light) => light.angle)
    for (let layers = 3; layers < ART_MAX_LAYERS; layers++) {
      const more = cornerAngles(layers + 1)
      cornerAngles(layers).forEach((angle, i) => expect(Math.cos(angle - (more[i] ?? NaN))).toBeCloseTo(1, 4))
      expect(lightAngles(layers + 1)).toEqual(lightAngles(layers))
    }
  })
})
