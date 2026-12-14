// Environment map — the city square (Potsdamer Platz, 1024×512) that lights
// Workspace and the cutaway, decoded into a half-float equirect texture.
//
// The law: the map ships as a 92,598-byte UltraHDR JPEG (quality 80), an SDR
// JPEG with a gain map that restores its HDR range, and decodes on the GPU of
// the renderer that asks.
//
// The fault: every room waited for the 1,540,678-byte Radiance HDR it
// replaces, which none could load before the 4 s late notice on a 100 KB/s
// first visit (m2, 2026-12-13, instruments/light-opening/roomOpening.mjs).
// three's UltraHDRLoader decodes on the CPU with an approximate formula:
// against the HDR it was 5.5% dimmer in total, with a 15% median error per
// channel. gainmap-js's GPU decoder was within 0.03% in total, 2.1% median,
// and Workspace's settled frame lit by it differed from the HDR's by at most
// 1 of 255, beyond run-to-run noise, on both backends (m2, 2026-12-13).
//
// The decoded pixels are read back into a DataTexture, flipped upright where
// the backend reads rows back top first. gainmap-js 3.4 flips them on every
// backend, so on WebGL 2, which reads the bottom row first, the map came out
// upside down and Workspace's frame differed from the HDR's by 17 of 255 on
// average (m2, 2026-12-13). Each renderer decodes its own, so none draws a
// texture another renderer disposed.
//
// Ownership: this module owns the file and its decoding; each scene owns how
// it lights with the map.
import { use } from 'react'
import { useThree } from '@react-three/fiber'
import { EquirectangularReflectionMapping, type DataTexture } from 'three'
import { WebGLBackend, WebGPURenderer } from 'three/webgpu'
import { HDRJPGLoader } from '@monogrid/gainmap-js/webgpu'

const ENVIRONMENT_URL = '/hdri/potsdamer_platz_1k.jpg'

const decoded = new WeakMap<WebGPURenderer, Promise<DataTexture>>()

async function decode(renderer: WebGPURenderer): Promise<DataTexture> {
  const result = await new HDRJPGLoader(renderer).loadAsync(ENVIRONMENT_URL)
  try {
    const texture = await result.toDataTexture({
      mapping: EquirectangularReflectionMapping,
      flipY: !(renderer.backend instanceof WebGLBackend),
    })
    // gainmap-js 3.4 leaves the texture at version 0, which three never uploads.
    texture.needsUpdate = true
    return texture
  } finally {
    result.dispose()
  }
}

/** The environment map, decoded once per renderer. A failed decode is retried by the next call. */
export function loadEnvironmentMap(renderer: WebGPURenderer): Promise<DataTexture> {
  const cached = decoded.get(renderer)
  if (cached) return cached
  const decoding = decode(renderer)
  decoded.set(renderer, decoding)
  decoding.catch(() => decoded.delete(renderer))
  return decoding
}

/** The environment map for this canvas's renderer; suspends until it is decoded. */
export function useEnvironmentMap(): DataTexture {
  const renderer = useThree((state) => state.gl)
  if (!(renderer instanceof WebGPURenderer)) throw new Error('The environment map needs the WebGPURenderer from SurfaceCanvas')
  return use(loadEnvironmentMap(renderer))
}
