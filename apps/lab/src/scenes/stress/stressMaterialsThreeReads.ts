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
  /** How many meshes hold a material, drawn on screen, other than the one they held at the last take or when first watched. */
  readonly replaced: () => number
  readonly stop: () => void
}

// Material changes are counted as they are written, not sampled at screen
// draws: a field that moved twice between two draws reads as one change. On
// the hosted runner's software adapter a draw after a finish change took up to
// 4.1 s, so the finish-version-bump fault's version move and the material
// swap after it fell between the same two draws and the check passed under
// the fault, while on the M2 it caught it on both engines (2026-12-20).
// A mesh's assignments are read in a microtask after the task that wrote
// them: the library swaps a material and puts it back inside one task (a
// stand-in look while a pipeline builds, surfaceCompile.ts; one material at a
// time while compiling, surfaceDrawPipelines.ts), and counting each of those
// writes failed a clean run with 8–13 changes per mesh on the M2
// (2026-12-20). A version, side or environment write to a material its mesh
// has drawn on screen counts at once, so the fault's version move counts even
// when the swap after it falls in the same task, as it did on native in CI run
// 50679062204. A material not yet drawn, such as a stand-in or the material
// just assigned, may change freely: a clean change bumps the new material's
// version in the task that assigns it (m2, 2026-12-20).
/** Makes `key` an own accessor of `target` that calls `onChange` after each write of a different value; the returned function puts the plain field back. */
function watchField<Owner extends THREE.Material | THREE.Mesh, Key extends keyof Owner>(target: Owner, key: Key, onChange: () => void): () => void {
  let value = target[key]
  Object.defineProperty(target, key, {
    configurable: true,
    enumerable: true,
    get: () => value,
    set: (next: Owner[Key]) => {
      const changed = next !== value
      value = next
      if (changed) onChange()
    },
  })
  return () => {
    Reflect.deleteProperty(target, key)
    target[key] = value
  }
}

/**
 * Counts, for each mesh of each scene drawn to the canvas, how often its
 * material state changed, and times each screen draw. A mesh is watched from
 * the first screen draw that reaches it, so a change made before then is not
 * counted. From then on each task that leaves the state changed counts once,
 * and so does each version, side or environment write to a material the mesh
 * has drawn on screen.
 */
export function countMaterialChanges(renderer: Drawing): MaterialChangeCounter {
  const original = renderer.render
  let started = performance.now()
  let screenDraws = 0
  const last = new Map<THREE.Mesh, string>()
  const holders = new Map<THREE.Material, Set<THREE.Mesh>>()
  const unwatch: (() => void)[] = []
  let changes = new Map<string, string[]>()
  let lastChangeMs = new Map<string, number>()
  let drawMs: number[] = []
  const written = new Set<THREE.Mesh>()
  const drawn = new WeakSet<THREE.Material>()
  const heldAtTake = new Map<THREE.Mesh, THREE.Material>()

  const record = (mesh: THREE.Mesh) => {
    if (Array.isArray(mesh.material)) return
    const state = materialState(mesh.material)
    const before = last.get(mesh)
    last.set(mesh, state)
    if (before === undefined || before === state) return
    const name = mesh.name || `mesh ${mesh.id}`
    const states = changes.get(name) ?? [before]
    states.push(state)
    changes.set(name, states)
    lastChangeMs.set(name, performance.now() - started)
  }
  const recordWritten = () => {
    written.forEach(record)
    written.clear()
  }
  const wrote = (mesh: THREE.Mesh) => {
    if (written.size === 0) queueMicrotask(recordWritten)
    written.add(mesh)
  }
  const hold = (material: THREE.Material, mesh: THREE.Mesh) => {
    let meshes = holders.get(material)
    if (!meshes) {
      const watchedBy = new Set<THREE.Mesh>()
      meshes = watchedBy
      holders.set(material, watchedBy)
      const recordHolders = () => watchedBy.forEach(drawn.has(material) ? record : wrote)
      unwatch.push(watchField(material, 'version', recordHolders), watchField(material, 'side', recordHolders))
      if ('envMap' in material) unwatch.push(watchField(material, 'envMap', recordHolders))
    }
    meshes.add(mesh)
  }
  const watchMesh = (mesh: THREE.Mesh) => {
    if (last.has(mesh) || Array.isArray(mesh.material)) return
    heldAtTake.set(mesh, mesh.material)
    hold(mesh.material, mesh)
    unwatch.push(watchField(mesh, 'material', () => {
      for (const meshes of holders.values()) meshes.delete(mesh)
      if (!Array.isArray(mesh.material)) hold(mesh.material, mesh)
      wrote(mesh)
    }))
    last.set(mesh, materialState(mesh.material))
  }

  renderer.render = (...args: never[]) => {
    const scene: unknown = args[0]
    const toScreen = renderer.getRenderTarget() === null && scene instanceof THREE.Object3D
    if (toScreen) {
      scene.traverse((object) => {
        if (object instanceof THREE.Mesh) watchMesh(object)
      })
    }
    const drawStart = performance.now()
    original.apply(renderer, args)
    if (!toScreen) return
    drawMs.push(performance.now() - drawStart)
    screenDraws++
    for (const mesh of last.keys()) if (!Array.isArray(mesh.material)) drawn.add(mesh.material)
  }
  return {
    screenDraws: () => screenDraws,
    take: () => {
      const counted = { changes, lastChangeMs, drawMs }
      started = performance.now()
      changes = new Map()
      lastChangeMs = new Map()
      drawMs = []
      for (const mesh of heldAtTake.keys()) if (!Array.isArray(mesh.material)) heldAtTake.set(mesh, mesh.material)
      return counted
    },
    replaced: () => {
      let count = 0
      for (const [mesh, held] of heldAtTake) {
        const { material } = mesh
        if (!Array.isArray(material) && material !== held && drawn.has(material)) count++
      }
      return count
    },
    stop: () => {
      renderer.render = original
      written.clear()
      unwatch.splice(0).reverse().forEach((restore) => restore())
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
