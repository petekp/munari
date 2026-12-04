import { expect, it } from 'vitest'
import { RectAreaLightTexturesLib } from 'three/examples/jsm/lights/RectAreaLightTexturesLib.js'
import { loadLtcTable } from '../../gpu/ltc'
import { softboxTables } from './softboxTables'

it('restores every upstream half-float component used to light a Surface in Three.js and WebGPU', async () => {
  const upstream = RectAreaLightTexturesLib.init()
  const matrix = upstream.LTC_HALF_1.image.data
  const source = upstream.LTC_HALF_2.image.data
  if (!(source instanceof Uint16Array)) throw new Error('Missing half-float Fresnel table')
  const fresnel = new Uint16Array(source.length / 2)
  const padded = new Uint16Array(source.length)
  for (let texel = 0; texel < source.length / 4; texel++) {
    const rg = source.subarray(texel * 4, texel * 4 + 2)
    fresnel.set(rg, texel * 2)
    padded.set(rg, texel * 4)
    padded[texel * 4 + 3] = 0x3c00
  }
  const three = softboxTables()
  const [gpuMatrix, gpuFresnel] = await Promise.all([loadLtcTable(1), loadLtcTable(2)])
  expect(three.LTC_HALF_1.image.data).toEqual(matrix)
  expect(three.LTC_HALF_2.image.data).toEqual(fresnel)
  expect(gpuMatrix.data).toEqual(matrix)
  expect(gpuFresnel.data).toEqual(padded)
})
