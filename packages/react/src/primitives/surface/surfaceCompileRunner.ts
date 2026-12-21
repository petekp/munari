// Build runner — the compiler's running pipeline builds, one per key, and
// the builds under other write flags that wait for the next draw.
//
// The law: three caches a node build when it finishes, so builds of equal
// keys started together each build in full: 35 of Knobs' meshes built one
// material's graph at once, 700 ms of main thread (m2, 2026-11-26). A build
// waits on the running one of its key instead. A build under another set
// of write flags starts in the next draw of the scene that holds its
// object, as every build does (surfaceCompile.ts preamble).
//
// Running builds are also kept by the pipeline they make. A crossing makes
// the one an object of its look draws with under its flags, unless
// depthWrite changes the shader (depthTest off, NodeMaterial.setup): then it
// only holds that object until the crossing ends.
//
// Ownership: this module starts builds and counts them for the output rest;
// what is held, and for how long, is surfaceCompile.ts's.

import type * as THREE from 'three'
import type { WebGPURenderer } from 'three/webgpu'
import { surfaceBelongsToScene } from './surfaceFrame'
import { startBuild, settle, crossings, standInClone } from './surfaceCompileBuild'
import { sharedKey, crossingKey } from './surfacePipelineKey'
import type { createOutputRest } from './surfaceOutputRest'

interface WaitingCrossing {
  readonly object: THREE.Object3D
  readonly materials: THREE.Material[]
  readonly signature: string
  readonly resolve: () => void
}

export interface BuildRunnerEvents {
  readonly requestDraw: () => void
  /** The last running build settled. */
  readonly lastBuildSettled: () => void
}

export interface BuildRunner {
  /** Build `materials` for `object`; `resolve` runs once every build, crossings included, settles. */
  build(scene: THREE.Scene, camera: THREE.Camera, object: THREE.Object3D, materials: THREE.Material[], signature: string, resolve: () => void): void
  /** Start the waiting crossings of objects `scene` holds. */
  cross(scene: THREE.Scene, camera: THREE.Camera): void
  crossingsWaiting(): number
  anyRunning(): boolean
  /** Whether a running build makes the pipeline of `sharedKey`. */
  isBuilding(sharedKey: string): boolean
  /** The materials three's running builds read, which they bind once their pipelines are made. */
  buildingMaterials(): readonly THREE.Material[]
  clear(): void
}

{
  const pipelineDelay = Number(new URLSearchParams(location.search).get('pipelineDelay') ?? 0)
  const proto = (globalThis as unknown as { GPUDevice?: { prototype: { createRenderPipelineAsync: (...args: unknown[]) => Promise<unknown>; __delayed?: boolean } } }).GPUDevice?.prototype
  if (pipelineDelay > 0 && proto && !proto.__delayed) {
    proto.__delayed = true
    const original = proto.createRenderPipelineAsync
    proto.createRenderPipelineAsync = function (this: unknown, ...args: unknown[]) {
      return original.apply(this, args).then((pipeline) => new Promise((resolve) => setTimeout(() => resolve(pipeline), pipelineDelay)))
    }
  }
}

{
  const queueDelay = Number(new URLSearchParams(location.search).get('queueDelay') ?? 0)
  const queue = (globalThis as unknown as { GPUQueue?: { prototype: { onSubmittedWorkDone: () => Promise<void>; __delayed?: boolean } } }).GPUQueue?.prototype
  if (queueDelay > 0 && queue && !queue.__delayed) {
    queue.__delayed = true
    const original = queue.onSubmittedWorkDone
    queue.onSubmittedWorkDone = function (this: unknown) {
      return original.apply(this).then(() => new Promise<void>((resolve) => setTimeout(resolve, queueDelay)))
    }
  }
}

export function createBuildRunner(renderer: WebGPURenderer, rest: ReturnType<typeof createOutputRest>, events: BuildRunnerEvents): BuildRunner {
  {
    const pipelines = (renderer as unknown as { _pipelines?: { isReady: (ro: { object: { position: { x: number } }; material: { type: string; uuid: string } }) => boolean; __witness?: boolean } })._pipelines
    if (pipelines && !pipelines.__witness) {
      pipelines.__witness = true
      const p2 = pipelines as unknown as { _getRenderPipeline: (ro: { object: { position: { x: number } }; material: { type: string } }, v: unknown, f: unknown, key: string, promises: unknown) => unknown }
      const make = p2._getRenderPipeline.bind(p2)
      const hash = (text: string) => { let h = 0; for (let i = 0; i < text.length; i++) h = (h * 31 + text.charCodeAt(i)) | 0; return (h >>> 0).toString(36).slice(0, 5) }
      p2._getRenderPipeline = (ro, v, f, key, promises) => {
        const g = globalThis as unknown as { __where?: string; __early?: string[] }
        if (/^switch [1-6]$/.test(g.__where ?? '')) (g.__early ??= []).push(`MAKE@${g.__where?.slice(7)}/t${ro.object.position.x.toFixed(0)}:${ro.material.type.replace('NodeMaterial', '')}:${promises ? 'async' : 'SYNC'}:${hash(String(key))}`)
        return make(ro, v, f, key, promises)
      }
      const original = pipelines.isReady.bind(pipelines)
      pipelines.isReady = (ro) => {
        const ready = original(ro)
        const g = globalThis as unknown as { __where?: string; __early?: string[] }
        if (!ready && /^switch [1-6]$/.test(g.__where ?? '')) (g.__early ??= []).push(`SKIP@${g.__where?.slice(7)}/t${ro.object.position.x.toFixed(0)}:${ro.material.type.replace('NodeMaterial', '')}:${ro.material.uuid.slice(0, 4)}:${hash(String((ro as unknown as { pipeline?: { cacheKey?: string } }).pipeline?.cacheKey))}`)
        return ready
      }
    }
  }
  const running = new Map<string, Promise<void>>()
  const crossingQueue = new Set<WaitingCrossing>()
  const pipelinesBuilding: string[] = []
  const building = new Set<THREE.Material>()
  const reading = (material: THREE.Material, started: Promise<void>): Promise<void> => {
    building.add(material)
    return started.finally(() => building.delete(material))
  }
  const startBuildOnce = (key: string, begin: () => Promise<void>, pipeline = key): Promise<void> => {
    const shared = running.get(key)
    if (shared) return shared
    rest.started()
    pipelinesBuilding.push(pipeline)
    {
      const g = globalThis as unknown as { __where?: string; __builds?: string[] }
      const t0 = performance.now()
      const id = (g.__builds ??= []).length
      g.__builds.push(`${g.__where}#${id} start ${key.length} ${key.slice(0, 60)}`)
      queueMicrotask(() => {})
      void Promise.resolve().then(() => running.get(key)?.finally(() => g.__builds?.push(`#${id} end ${(performance.now() - t0).toFixed(0)}ms at ${g.__where}`)))
    }
    let started: Promise<void>
    try {
      started = begin()
      const delay = Number(new URLSearchParams(location.search).get('buildDelay') ?? 0)
      if (delay > 0) started = started.then(() => new Promise((resolve) => setTimeout(resolve, delay)))
    } catch (error) {
      started = Promise.reject(error)
    }
    const done: Promise<void> = started.finally(() => {
      rest.settled()
      if (running.get(key) === done) running.delete(key)
      pipelinesBuilding.splice(pipelinesBuilding.indexOf(pipeline), 1)
      if (rest.pending() === 0) events.lastBuildSettled()
    })
    running.set(key, done)
    return done
  }
  return {
    build(scene, camera, object, materials, signature, resolve) {
      const builds = materials.map((material) => startBuildOnce(sharedKey(object, material, signature, false), () => reading(material, startBuild(renderer, scene, camera, object, material))))
      if (crossings(materials).length === 0) {
        settle(builds, resolve)
        return
      }
      settle(builds, () => {
        crossingQueue.add({ object, materials, signature, resolve })
        events.requestDraw()
      })
    },
    cross(scene, camera) {
      for (const entry of [...crossingQueue]) {
        if (!surfaceBelongsToScene(entry.object, scene)) continue
        crossingQueue.delete(entry)
        // Released while it waited: its clones are disposed.
        if (entry.materials.length === 0) {
          entry.resolve()
          continue
        }
        const builds = crossings(entry.materials).map(({ built, flags }) => {
          return startBuildOnce(crossingKey(entry.object, built, flags, entry.signature), () => {
            const clone = standInClone(built)
            entry.materials.push(clone)
            const started = startBuild(renderer, scene, camera, entry.object, clone)
            // The node build was found before startBuild returned; the
            // pipeline is made after its first await, with these flags.
            clone.colorWrite = flags.colorWrite
            clone.depthWrite = flags.depthWrite
            clone.stencilWrite = flags.stencilWrite
            return reading(clone, started)
          }, sharedKey(entry.object, built, entry.signature, false, flags))
        })
        settle(builds, entry.resolve)
      }
    },
    crossingsWaiting: () => crossingQueue.size,
    anyRunning: () => pipelinesBuilding.length > 0,
    isBuilding: (key) => pipelinesBuilding.includes(key),
    buildingMaterials: () => [...building],
    clear() {
      crossingQueue.clear()
    },
  }
}
