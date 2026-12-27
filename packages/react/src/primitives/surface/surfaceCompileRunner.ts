// Build runner — the compiler's running pipeline builds, one per key, and
// the builds that wait for a later draw.
//
// The law: three caches a node build when it finishes, so builds of equal
// keys started together each build in full: 35 of Knobs' meshes built one
// material's graph at once, 700 ms of main thread (m2, 2026-11-26). A build
// waits on the running one of its key instead. A build under another set
// of write flags starts in the next draw of the scene that holds its
// object, as every build does (surfaceCompile.ts preamble).
//
// Every build a draw asks for goes through one queue, and each draw takes a
// turn. A build whose object would draw nothing starts at once; the others
// start only until 2 ms have passed. three makes a shader in JavaScript, and its
// yields come back before the next frame. Until 2026-12-26 a key light given a
// size started the builds of 12 cards in one draw, and the page froze for
// about 200 ms (m5, Chrome 159). A build starts only in a scene that still has the
// lights and environment it was asked for, because three reads both into the
// shader.
//
// Ownership: this module starts builds and counts them for the output rest;
// what is held, and for how long, is surfaceCompile.ts's.

import type * as THREE from 'three'
import type { WebGPURenderer } from 'three/webgpu'
import { surfaceBelongsToScene } from './surfaceFrame'
import { startBuild, settle, crossings, standInClone, type Crossing } from './surfaceCompileBuild'
import { sharedKey, crossingKey, objectStateKey } from './surfacePipelineKey'
import type { createOutputRest } from './surfaceOutputRest'

/** What to build. */
export interface BuildRequest {
  readonly scene: THREE.Scene
  readonly object: THREE.Object3D
  /** The clones to build with, emptied once their owner releases them. */
  readonly materials: THREE.Material[]
  readonly signature: string
  /** Runs once every build, crossings included, settles. */
  readonly resolve: () => void
}

/** What a draw asks to build. */
export interface TurnRequest extends BuildRequest {
  /**
   * The camera that asked. Any camera's draw can start the build, but three
   * collects only the object and lights this one sees, and reads its
   * projection into the shader.
   */
  readonly camera: THREE.Camera
  /** The object draws nothing until it is built, so its builds wait for no turn. */
  readonly urgent: boolean
  /** The object's state the builds are for (`objectStateKey`). */
  readonly objectStateKey: string
  /** Runs instead of `resolve` when the object has left the scene, or its state has changed. */
  readonly dropped: () => void
}

interface Turn {
  readonly request: TurnRequest
  readonly start: (scene: THREE.Scene) => void
}

// A draw starts no more waiting builds once the ones it started took this long.
// A build cannot stop halfway, and a finish's shader takes longer than this, so
// it goes alone; one that finds its shader made takes less, and the next one
// starts with it.
const TURN_MS = 2

export interface BuildRunnerEvents {
  readonly requestDraw: () => void
  /** The last running build settled. */
  readonly lastBuildSettled: () => void
}

export interface RunningBuild {
  readonly material: THREE.Material
  readonly environment: THREE.Texture | null
}

export interface BuildRunner {
  /** Build now, and the crossings in the next `startCrossings`. */
  build(request: BuildRequest, camera: THREE.Camera): void
  /** Build in this turn or a later one. */
  buildInTurn(request: TurnRequest): void
  /** Start the crossings of `build` that wait for objects `scene` holds, of the scene states `isDue` accepts. */
  startCrossings(scene: THREE.Scene, camera: THREE.Camera, isDue: (signature: string) => boolean): void
  /** Start the builds whose turn it is, or all of them, of the ones for objects in `scene` as `signature` names it. */
  takeTurn(scene: THREE.Scene, signature: string, allAtOnce: boolean): void
  crossingsWaiting(): number
  /** What three's running builds read, which they bind once their pipelines are made. */
  runningBuilds(): readonly RunningBuild[]
  clear(): void
}

export function createBuildRunner(renderer: WebGPURenderer, rest: ReturnType<typeof createOutputRest>, events: BuildRunnerEvents): BuildRunner {
  const running = new Map<string, Promise<void>>()
  const crossingQueue = new Set<BuildRequest>()
  const turns = new Set<Turn>()
  const building = new Set<RunningBuild>()
  const reading = ({ environment }: THREE.Scene, material: THREE.Material, started: Promise<void>): Promise<void> => {
    const build = { material, environment }
    building.add(build)
    return started.finally(() => building.delete(build))
  }
  const startBuildOnce = (key: string, begin: () => Promise<void>): Promise<void> => {
    const shared = running.get(key)
    if (shared) return shared
    rest.started()
    let started: Promise<void>
    try {
      started = begin()
    } catch (error) {
      started = Promise.reject(error)
    }
    const done: Promise<void> = started.finally(() => {
      rest.settled()
      if (running.get(key) === done) running.delete(key)
      if (rest.pending() === 0) events.lastBuildSettled()
    })
    running.set(key, done)
    return done
  }
  const startFirst = ({ scene, object, signature }: BuildRequest, material: THREE.Material, camera: THREE.Camera) =>
    startBuildOnce(sharedKey(object, material, signature, false), () => reading(scene, material, startBuild(renderer, scene, camera, object, material)))
  const startCrossing = ({ scene, object, materials, signature }: BuildRequest, { built, flags }: Crossing, camera: THREE.Camera) =>
    startBuildOnce(crossingKey(object, built, flags, signature), () => {
      const clone = standInClone(built)
      materials.push(clone)
      const started = startBuild(renderer, scene, camera, object, clone)
      // The node build was found before startBuild returned; the
      // pipeline is made after its first await, with these flags.
      clone.colorWrite = flags.colorWrite
      clone.depthWrite = flags.depthWrite
      clone.stencilWrite = flags.stencilWrite
      return reading(scene, clone, started)
    })
  const inTurn = (request: TurnRequest, start: (request: TurnRequest) => Promise<void>) =>
    new Promise<void>((settled, failed) => {
      turns.add({ request, start: (scene) => void start({ ...request, scene }).then(settled, failed) })
    })
  return {
    build(request, camera) {
      const builds = request.materials.map((material) => startFirst(request, material, camera))
      if (crossings(request.materials).length === 0) {
        settle(builds, request.resolve)
        return
      }
      settle(builds, () => {
        crossingQueue.add(request)
        events.requestDraw()
      })
    },
    buildInTurn(request) {
      const builds = request.materials.map((material) => inTurn(request, (inScene) => startFirst(inScene, material, request.camera)))
      settle(builds, () => {
        const waiting = crossings(request.materials)
        if (waiting.length === 0) {
          request.resolve()
          return
        }
        settle(waiting.map((crossing) => inTurn(request, (inScene) => startCrossing(inScene, crossing, request.camera))), request.resolve)
        events.requestDraw()
      })
    },
    startCrossings(scene, camera, isDue) {
      for (const request of [...crossingQueue]) {
        if (!isDue(request.signature) || !surfaceBelongsToScene(request.object, scene)) continue
        crossingQueue.delete(request)
        // Released while it waited, its clones are disposed and it has none.
        settle(crossings(request.materials).map((crossing) => startCrossing({ ...request, scene }, crossing, camera)), request.resolve)
      }
    },
    takeTurn(scene, signature, allAtOnce) {
      const urgentFirst = [...turns].sort((a, b) => Number(b.request.urgent) - Number(a.request.urgent))
      let from: number | null = null
      let waiting = 0
      for (const turn of urgentFirst) {
        const { request } = turn
        const isReleased = request.materials.length === 0
        if (isReleased) {
          turns.delete(turn)
          continue
        }
        const isHere = surfaceBelongsToScene(request.object, scene)
        if (!isHere && request.scene !== scene) continue
        const isAsAsked = isHere && objectStateKey(request.object) === request.objectStateKey
        if (!isAsAsked) {
          turns.delete(turn)
          request.dropped()
          continue
        }
        if (request.signature !== signature) continue
        if (!request.urgent && !allAtOnce) {
          from ??= performance.now()
          if (performance.now() - from >= TURN_MS) {
            waiting++
            continue
          }
        }
        turns.delete(turn)
        turn.start(scene)
      }
      if (waiting > 0) events.requestDraw()
    },
    crossingsWaiting: () => crossingQueue.size,
    runningBuilds: () => [...building],
    clear() {
      crossingQueue.clear()
      turns.clear()
    },
  }
}
