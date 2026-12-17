// Render samples — the frame-surface gate's reads of what a canvas drew.
//
// The law: a sample is read after render() returns, in the same task, before
// the browser presents and replaces the canvas texture. WebGPU cannot read the
// canvas inside a draw callback, because the frame's commands are submitted
// when render() returns. Every stage of the gate reads its pixels here, so the
// stale-sample oracle fault reaches all of them.
//
// Ownership: this module reads pixels and hands them to whoever waits on a
// render; each stage in main.tsx and taintedStage.tsx judges them.

import { useLayoutEffect } from 'react'
import { useThree, type RootState } from '@react-three/fiber'
import * as THREE from 'three'
import { WebGPURenderer } from 'three/webgpu'
import type { RGB } from './frameSurfaceHelpers'

const query = new URLSearchParams(location.search)
// Oracle fault: read the canvas before each render, so every sample holds the
// previous frame. The gate must fail under it.
const staleSampleFault = query.has('staleSample')

// Fiber's state type names only WebGLRenderer; SurfaceCanvas creates a
// WebGPURenderer.
export function gateRenderer(state: RootState): WebGPURenderer {
  const renderer = state.gl
  if (!(renderer instanceof WebGPURenderer)) throw new Error('gate Canvas is not using WebGPURenderer')
  return renderer
}

const readback = document.createElement('canvas')
const readbackContext = readback.getContext('2d', { willReadFrequently: true })!

// WebGPU cannot read the canvas inside a draw callback: the frame's commands
// are submitted when render() returns. Callers sample after render() in the
// same task, before the browser presents and replaces the canvas texture.
export function sampleStripes(renderer: WebGPURenderer): RGB[] {
  const size = renderer.getDrawingBufferSize(new THREE.Vector2())
  readback.width = size.x
  readback.height = size.y
  readbackContext.drawImage(renderer.domElement, 0, 0)
  const sampled: RGB[] = []
  for (let index = 0; index < 4; index += 1) {
    const x = Math.floor(((index + 0.5) * size.x) / 4)
    const y = Math.floor(size.y / 2)
    const pixel = readbackContext.getImageData(x, y, 1, 1).data
    sampled.push([pixel[0]!, pixel[1]!, pixel[2]!])
  }
  return sampled
}

export async function sampleTargetStripes(
  renderer: WebGPURenderer,
  target: THREE.RenderTarget,
): Promise<RGB[]> {
  const sampled: RGB[] = []
  for (let index = 0; index < 4; index += 1) {
    const pixel = await renderer.readRenderTargetPixelsAsync(
      target,
      Math.floor(((index + 0.5) * target.width) / 4),
      Math.floor(target.height / 2),
      1,
      1,
    )
    sampled.push([pixel[0]!, pixel[1]!, pixel[2]!])
  }
  return sampled
}

/** Render, then read the canvas, honoring the stale-sample fault. */
export function renderAndSample(renderer: WebGPURenderer, render: () => void): RGB[] {
  const stale = staleSampleFault ? sampleStripes(renderer) : null
  render()
  return stale ?? sampleStripes(renderer)
}

const afterRender = new WeakMap<WebGPURenderer, ((sampled: RGB[]) => void)[]>()

/** Run `deliver` with this render's canvas pixels once render() returns. */
export function whenRendered(renderer: WebGPURenderer, deliver: (sampled: RGB[]) => void): void {
  const queue = afterRender.get(renderer)
  if (queue) queue.push(deliver)
  else afterRender.set(renderer, [deliver])
}

export function drainRendered(renderer: WebGPURenderer, sampled: RGB[]): void {
  const queue = afterRender.get(renderer)
  if (!queue) return
  afterRender.delete(renderer)
  for (const deliver of queue) deliver(sampled)
}

/** Deliver canvas samples to whenRendered callers on a Canvas with no monitor. */
export function SampleAfterRender() {
  const renderer = useThree(gateRenderer)
  useLayoutEffect(() => {
    const original = renderer.render
    const wrapped: typeof renderer.render = (scene, camera) => {
      drainRendered(renderer, renderAndSample(renderer, () => original.call(renderer, scene, camera)))
    }
    renderer.render = wrapped
    return () => {
      if (renderer.render === wrapped) renderer.render = original
    }
  }, [renderer])
  return null
}

export function maxError(actual: readonly RGB[], expected: readonly RGB[]): number {
  let maximum = 0
  for (let stripe = 0; stripe < expected.length; stripe += 1) {
    for (let channel = 0; channel < 3; channel += 1) {
      maximum = Math.max(
        maximum,
        Math.abs(actual[stripe]![channel]! - expected[stripe]![channel]!),
      )
    }
  }
  return maximum
}

export function isClearOnly(sampled: readonly RGB[]): boolean {
  return sampled.every((rgb) => rgb.every((channel) => channel <= 1))
}
