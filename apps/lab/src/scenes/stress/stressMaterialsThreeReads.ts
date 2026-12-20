// Stress materials (three.js) reads — canvas draw watching and blocking-build
// counting.
//
// Ownership: these wrap a renderer or device and restore it when the returned
// stop runs.

import type * as THREE from 'three'
import type { WebGPURenderer } from 'three/webgpu'
import { snapshotCanvas, type CanvasRead } from './stressPixels'

export interface Drawing {
  getRenderTarget(): THREE.RenderTarget | null
  render(...args: never[]): void
}

/** Calls `onDraw` with a reader of the canvas after each render that reached it, until the returned stop runs. */
export function watchScreenDraws(renderer: Drawing, canvas: HTMLCanvasElement, onDraw: (read: CanvasRead) => void): () => void {
  const original = renderer.render
  renderer.render = (...args: never[]) => {
    original.apply(renderer, args)
    if (renderer.getRenderTarget() === null) onDraw(snapshotCanvas(canvas))
  }
  return () => { renderer.render = original }
}

export function pipelineDevice(renderer: WebGPURenderer): GPUDevice | null {
  if (!('device' in renderer.backend)) return null
  const { device } = renderer.backend
  return device instanceof GPUDevice ? device : null
}

export interface BlockingBuilds {
  readonly calls: number
  readonly labels: readonly string[]
}

/** Counts calls to the device's blocking `createRenderPipeline` until the returned stop runs, which returns them. */
export function countBlockingBuilds(device: GPUDevice): () => BlockingBuilds {
  const original = device.createRenderPipeline
  const labels: string[] = []
  device.createRenderPipeline = (descriptor) => {
    labels.push(`${descriptor.label ?? 'unlabelled'}@${Math.round(performance.now())}`)
    return original.call(device, descriptor)
  }
  return () => {
    device.createRenderPipeline = original
    return { calls: labels.length, labels }
  }
}

export function brightest(pixel: readonly number[]): number {
  return Math.max(pixel[0] ?? 0, pixel[1] ?? 0, pixel[2] ?? 0)
}

export function distanceFromBlack(pixel: readonly number[]): number {
  return Math.hypot(pixel[0] ?? 0, pixel[1] ?? 0, pixel[2] ?? 0)
}
