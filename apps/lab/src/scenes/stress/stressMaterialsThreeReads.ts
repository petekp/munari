// Stress materials (three.js) reads — canvas draw watching, material-change
// counting and blocking-build counting.
//
// Ownership: these wrap a renderer or device and restore it when the returned
// stop runs.

import * as THREE from 'three'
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

// What changes a mesh's pipeline from its material's side: the material,
// its version (every `needsUpdate`, and three's physical setters when an
// amount crosses zero), its side and the environment it reflects.
function materialState(material: THREE.Material): string {
  const reflected = 'envMap' in material && material.envMap instanceof THREE.Texture ? `texture ${material.envMap.id}` : 'none'
  return `${material.type} ${material.uuid.slice(0, 8)} v${material.version} side ${material.side} env ${reflected}`
}

export interface MaterialChanges {
  /** The material states each mesh passed through, its state before the first change first, by mesh name or id. */
  readonly changes: ReadonlyMap<string, readonly string[]>
  /** ms from the start of counting to each mesh's last material change. */
  readonly lastChangeMs: ReadonlyMap<string, number>
  /** Main-thread ms inside each screen draw. */
  readonly drawMs: readonly number[]
}

export interface MaterialChangeCounter {
  readonly screenDraws: () => number
  /** What was counted since the last take, or since counting began; counting starts again from here. */
  readonly take: () => MaterialChanges
  readonly stop: () => void
}

/**
 * Counts, for each mesh of each scene drawn to the canvas, how often its
 * material state changed between screen draws, and times each screen draw.
 * A mesh's first state is read at the first screen draw, so a change made
 * before it is not counted. Read before the render, so what the canvas
 * draws in a mesh's place while it holds it is not counted.
 */
export function countMaterialChanges(renderer: Drawing): MaterialChangeCounter {
  const original = renderer.render
  let started = performance.now()
  let screenDraws = 0
  const last = new Map<THREE.Mesh, string>()
  let changes = new Map<string, string[]>()
  let lastChangeMs = new Map<string, number>()
  let drawMs: number[] = []
  renderer.render = (...args: never[]) => {
    const scene: unknown = args[0]
    const toScreen = renderer.getRenderTarget() === null && scene instanceof THREE.Object3D
    if (toScreen) {
      scene.traverse((object) => {
        if (!(object instanceof THREE.Mesh) || Array.isArray(object.material)) return
        const state = materialState(object.material)
        const before = last.get(object)
        last.set(object, state)
        if (before === undefined || before === state) return
        const name = object.name || `mesh ${object.id}`
        const states = changes.get(name) ?? [before]
        states.push(state)
        changes.set(name, states)
        lastChangeMs.set(name, performance.now() - started)
      })
    }
    const drawStart = performance.now()
    original.apply(renderer, args)
    if (!toScreen) return
    drawMs.push(performance.now() - drawStart)
    screenDraws++
  }
  return {
    screenDraws: () => screenDraws,
    take: () => {
      const counted = { changes, lastChangeMs, drawMs }
      started = performance.now()
      changes = new Map()
      lastChangeMs = new Map()
      drawMs = []
      return counted
    },
    stop: () => {
      renderer.render = original
    },
  }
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
