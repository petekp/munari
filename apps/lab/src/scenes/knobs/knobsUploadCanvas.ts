// Upload canvas — a small 2D canvas that Knobs redraws and uploads as a
// texture, in the storage its renderer's adapter can upload without waiting.
//
// The law (decisions.md #74, platform.md #53): on a software adapter the
// canvas keeps its pixels in CPU memory (`willReadFrequently`); on a real GPU
// it keeps GPU storage. Chrome uploads a GPU-backed 2D canvas by reading it
// back behind every queued GPU frame. On SwiftShader in an amd64 container
// (Chrome 159, m2, 2026-12-19) Knobs' room upload held the main thread
// 514-576 ms and its corona 286-294 ms; from CPU storage the room took 1 ms.
// CPU storage on Metal moves the drawing onto the main thread: drawing and
// uploading Knobs' two canvases took 81-85 ms of it a second, against 6-8 ms
// with GPU storage, so no one storage serves both adapters.
//
// Ownership: three's WebGPU backend holds the device; this module reads its
// adapter once, when the canvas is made, since a context's storage is fixed
// at creation. A renderer without a device yet takes GPU storage, as the
// library's capture canvases do when the adapter does not answer (#74).

import type * as THREE from 'three'
import { WebGPURenderer } from 'three/webgpu'

/** The renderer R3F hands a scene: SurfaceCanvas makes a WebGPURenderer. */
export type SceneRenderer = THREE.WebGLRenderer | WebGPURenderer

function onSoftwareAdapter(renderer: SceneRenderer): boolean {
  if (!(renderer instanceof WebGPURenderer)) return false
  const { backend } = renderer
  return 'device' in backend && backend.device instanceof GPUDevice && backend.device.adapterInfo.isFallbackAdapter
}

/** A `width`×`height` canvas's 2D context, in the storage `renderer` uploads from without a readback. */
export function uploadCanvasContext(renderer: SceneRenderer, width: number, height: number): CanvasRenderingContext2D {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d', { willReadFrequently: onSoftwareAdapter(renderer) })
  if (!context) throw new Error('Knobs needs a 2D canvas context for its uploaded pictures')
  return context
}
