// Upload canvas — a small 2D canvas that Knobs redraws and uploads as a
// texture, with its pixels copied into a DataTexture instead of the
// canvas itself being uploaded.
//
// The law: the canvas keeps its pixels in CPU memory (`willReadFrequently`),
// and each upload copies them out with getImageData and sends them with
// writeTexture. Chrome uploads a 2D canvas into WebGPU with
// copyExternalImageToTexture, which reads a GPU-backed canvas back behind
// every queued GPU frame (decisions.md #74). On SwiftShader in an amd64
// container (Chrome 159, m2, 2026-12-19) that held the main thread 514-576 ms
// per room upload and 286-294 ms per corona upload. A CPU-backed canvas avoids
// the readback, but on Metal its copyExternalImageToTexture took 1.2-1.3 ms
// against 0-0.1 ms for a GPU-backed one; writeTexture of the same pixels is the
// path Marble Hand's room uses.
//
// Ownership: the caller paints the context and calls `upload` when the
// picture changed; three uploads the DataTexture on its next use.

import * as THREE from 'three'

export interface UploadCanvas {
  readonly context: CanvasRenderingContext2D
  readonly texture: THREE.DataTexture
  /** Copies the canvas's current pixels into the texture and marks it for upload. */
  upload(): void
}

/** A `width`×`height` CPU-backed canvas and the texture its pixels upload into. */
export function createUploadCanvas(width: number, height: number): UploadCanvas {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d', { willReadFrequently: true })
  if (!context) throw new Error('Knobs needs a 2D canvas context for its uploaded pictures')
  const texture = new THREE.DataTexture(new Uint8Array(width * height * 4), width, height, THREE.RGBAFormat, THREE.UnsignedByteType)
  // A canvas's rows run top-down, and a CanvasTexture flips them; so does this.
  texture.flipY = true
  // CanvasTexture's sampling, which these pictures had before.
  texture.magFilter = THREE.LinearFilter
  texture.minFilter = THREE.LinearMipmapLinearFilter
  texture.generateMipmaps = true
  return {
    context,
    texture,
    upload() {
      const { data } = context.getImageData(0, 0, width, height)
      texture.image.data = new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
      texture.needsUpdate = true
    },
  }
}
