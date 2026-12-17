// Environment bake harness — what every mode of the environment-bake page
// shares: the record run.mjs reads, solid-colour sources, the mirror
// sphere that shows which environment a frame drew, and the readback.
//
// A mirror sphere reflects its environment and nothing else: under a
// solid-colour environment its centre pixel is that colour, and under no
// environment or an atlas not yet baked (cleared to zero, decisions.md
// #135) it is black. Reading that pixel in the same task as the draw
// tells which environment the frame presented.
//
// Ownership: the modes record events; run.mjs judges them.

import * as THREE from 'three'
import { MeshStandardNodeMaterial, WebGPURenderer } from 'three/webgpu'

export const SIZE = 128

export interface EnvironmentBakeRecord {
  mode: string
  backend: string
  done: boolean
  /** Ordered observations; each mode documents its own. */
  readonly events: Record<string, string | number | boolean | null>[]
  readonly errors: string[]
  /** Canvas RGBA bytes, base64, by name. */
  readonly images: Record<string, string>
}

declare global {
  interface Window {
    __envPipelines: { kind: 'blocking' | 'async'; frame: number; label?: string }[]
    __envFrame: number
    __envPipelinesBuilding: number
    __envLastPipelineSettled: number
    __environmentBake: EnvironmentBakeRecord
  }
}

export function createRecord(mode: string): EnvironmentBakeRecord {
  const record: EnvironmentBakeRecord = { mode, backend: 'unknown', done: false, events: [], errors: [], images: {} }
  window.__environmentBake = record
  return record
}

export function backendOf(renderer: WebGPURenderer): string {
  return 'isWebGPUBackend' in renderer.backend && renderer.backend.isWebGPUBackend === true ? 'webgpu' : 'webgl2'
}

export function asRenderer(gl: THREE.WebGLRenderer | WebGPURenderer): WebGPURenderer {
  if (!(gl instanceof WebGPURenderer)) throw new Error('SurfaceCanvas did not supply a WebGPURenderer')
  return gl
}

export const COLORS = { red: [255, 0, 0], green: [0, 255, 0], blue: [0, 0, 255] } as const
export type ColorName = keyof typeof COLORS

/** An equirect of one colour, ready to draw. */
export function solidEquirect(color: ColorName): THREE.DataTexture {
  const [r, g, b] = COLORS[color]
  const data = new Uint8Array(8 * 4 * 4)
  for (let i = 0; i < data.length; i += 4) data.set([r, g, b, 255], i)
  const texture = new THREE.DataTexture(data, 8, 4)
  texture.mapping = THREE.EquirectangularReflectionMapping
  texture.colorSpace = THREE.SRGBColorSpace
  texture.needsUpdate = true
  return texture
}

/** An equirect texture with no image yet: give it solidEquirect(color).image later. */
export function imagelessEquirect(): THREE.DataTexture {
  const texture = new THREE.DataTexture(null, 8, 4)
  texture.mapping = THREE.EquirectangularReflectionMapping
  texture.colorSpace = THREE.SRGBColorSpace
  return texture
}

/** A metal sphere that fills the middle of the canvas under the default camera at z = 3. */
export function mirrorSphere(): THREE.Mesh {
  return new THREE.Mesh(new THREE.SphereGeometry(1, 48, 24), new MeshStandardNodeMaterial({ color: '#ffffff', metalness: 1, roughness: 0 }))
}

const readback = document.createElement('canvas')
readback.width = readback.height = SIZE
const readbackContext = readback.getContext('2d', { willReadFrequently: true })

/** A pixel of the canvas scaled to SIZE × SIZE, read in the task that drew it. */
export function pixelAt(renderer: WebGPURenderer, x: number, y: number): readonly [number, number, number] {
  if (!readbackContext) throw new Error('readback context unavailable')
  readbackContext.clearRect(0, 0, SIZE, SIZE)
  readbackContext.drawImage(renderer.domElement, 0, 0, SIZE, SIZE)
  const [r = 0, g = 0, b = 0] = readbackContext.getImageData(x, y, 1, 1).data
  return [r, g, b]
}

/** The canvas's centre pixel, read in the task that drew it. */
export function centerPixel(renderer: WebGPURenderer): readonly [number, number, number] {
  return pixelAt(renderer, SIZE / 2, SIZE / 2)
}

/** The colour a pixel shows, or 'black', or 'other'. */
export function colorOf([r, g, b]: readonly [number, number, number]): ColorName | 'black' | 'other' {
  if (r < 24 && g < 24 && b < 24) return 'black'
  if (r > 150 && g < 60 && b < 60) return 'red'
  if (g > 150 && r < 60 && b < 60) return 'green'
  if (b > 150 && r < 60 && g < 60) return 'blue'
  return 'other'
}

export function fail(record: EnvironmentBakeRecord, cause: unknown): void {
  record.errors.push(cause instanceof Error ? `${cause.name}: ${cause.message}` : String(cause))
}
