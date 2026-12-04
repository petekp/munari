// Softbox tables — the LTC lookup tables three's RectAreaLight needs before a
// softbox key compiles, decoded from 64 × 64 half floats.
//
// The law: RectAreaLightNode reads every channel of its first table and only
// x and y of its second, and it samples the float pair or the half pair by
// whether the device filters float32 textures. A half-float pair filters
// everywhere, so one pair fills both slots. The decoded values match three's
// half-float tables bit for bit (decision #79).

import * as THREE from 'three'
import type { RectAreaLightTexturesLib } from 'three/webgpu'
import encoded from './ltc/ltc64Half'
import { decodeSoftboxTableData, SOFTBOX_TABLE_SIZE } from './softboxTableData'

function halfTexture(data: Uint16Array, format: THREE.PixelFormat): THREE.DataTexture {
  const texture = new THREE.DataTexture(
    data,
    SOFTBOX_TABLE_SIZE,
    SOFTBOX_TABLE_SIZE,
    format,
    THREE.HalfFloatType,
    THREE.UVMapping,
    THREE.ClampToEdgeWrapping,
    THREE.ClampToEdgeWrapping,
    THREE.LinearFilter,
    THREE.NearestFilter,
    1,
  )
  texture.needsUpdate = true
  return texture
}

/** The two tables, RGBA then RG, in both of RectAreaLightNode's slots. */
export function softboxTables(): RectAreaLightTexturesLib {
  const { matrix, fresnel } = decodeSoftboxTableData(encoded)
  const first = halfTexture(matrix, THREE.RGBAFormat)
  const second = halfTexture(fresnel, THREE.RGFormat)
  return { LTC_FLOAT_1: first, LTC_FLOAT_2: second, LTC_HALF_1: first, LTC_HALF_2: second }
}
