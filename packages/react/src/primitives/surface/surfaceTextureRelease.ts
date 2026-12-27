// Texture releases — a texture handed back while a SurfaceCanvas may still
// draw it, freed once nothing the canvas draws, holds or replays reaches it.
//
// The law: a released texture is freed only when no scene the canvas draws
// shows it as its environment or background, or samples it through its
// background or environment node, no material or spot light's map in those
// scenes samples it, no scene's held state rolls back to it, no look that can
// stand in for an object samples it, no presenter build waiting for adoption
// samples it, no build still running reads it, and every render bundle in
// those scenes has been told to record again (decisions.md #134). The hold
// keeps drawing an old environment, and every object its old look, until the
// new one is built: 13-14 frames for one cold object (decisions.md #81). A
// render bundle replays the bind groups it recorded until its version moves
// (three 0.186.1, Renderer._bundleNeedsUpdate), so a texture freed under a
// bundle not yet recorded again would be a destroyed texture in a submit.
//
// The fault this prevents: Cutaway freed a PMREM texture while a frame still
// drew it, and on about one snapDOM load in three the canvas went empty
// (CutawayPrototype.tsx, StudioEnvironment).
//
// Ownership: this module decides when a texture may be freed, at the end of a
// frame in which the canvas drew; the caller says how to free it. The
// compiler stamps each draw with its frame and records which objects showed a
// stand-in.

import * as THREE from 'three'
import { BundleGroup, Node } from 'three/webgpu'
import { isDevelopmentRuntime } from '../../lib/developmentRuntime'
import type { RunningBuild } from './surfaceCompileRunner'
import type { TextureRelease } from './surfaceCompilerTypes'
import type { HeldObject, Look, SceneRecord } from './surfaceHold'

/** Whether `material` samples `texture`, through a texture property or any node in its graphs. */
export function materialReaches(material: THREE.Material, texture: THREE.Texture): boolean {
  const visited = new Set<Node>()
  for (const value of Object.values(material)) {
    if (value === texture) return true
    if (value instanceof Node && graphReaches(value, texture, visited)) return true
  }
  return false
}

function graphReaches(node: Node, texture: THREE.Texture, visited: Set<Node>): boolean {
  if (visited.has(node)) return false
  visited.add(node)
  if ('value' in node && node.value === texture) return true
  for (const child of node.getChildren()) if (graphReaches(child, texture, visited)) return true
  return false
}

/** Whether `scene` itself, apart from its objects, shows or samples `texture`. */
function sceneReaches(scene: THREE.Scene, texture: THREE.Texture): boolean {
  if (scene.environment === texture || scene.background === texture) return true
  const visited = new Set<Node>()
  return [scene.backgroundNode, scene.environmentNode].some((node) => node instanceof Node && graphReaches(node, texture, visited))
}

const materialsOf = (object: THREE.Object3D): readonly THREE.Material[] => {
  if (!('material' in object)) return []
  const { material } = object
  if (Array.isArray(material)) return material.filter((entry) => entry instanceof THREE.Material)
  return material instanceof THREE.Material ? [material] : []
}

const lookReaches = (look: Look | null, texture: THREE.Texture): boolean => look !== null && look.canStandIn && look.materials.some((clone) => materialReaches(clone, texture))

export interface CanvasDraws {
  readonly scenes: Map<THREE.Scene, SceneRecord>
  readonly records: ReadonlyMap<THREE.Object3D, HeldObject>
  /** The clones of presenter builds that will draw once adopted. */
  readonly presenterMaterials: () => readonly THREE.Material[]
  /** The builds still running, dropped looks' included: three binds what they read when the build finishes. */
  readonly runningBuilds: () => readonly RunningBuild[]
  readonly requestDraw: () => void
}

interface Waiting {
  readonly release: TextureRelease
  bundlesTold: boolean
  warned: boolean
}

export function createTextureReleases(draws: CanvasDraws) {
  const waiting = new Set<Waiting>()
  const bundlesToRecord = new Set<BundleGroup>()

  // A draw that is not in this frame keeps no claim on what it drew: its
  // scene's held state and the looks of objects it held are let go.
  const letGo = (texture: THREE.Texture, frame: number) => {
    for (const record of draws.scenes.values()) {
      if (record.frame !== frame && record.state?.environment === texture) record.state = null
    }
    for (const record of draws.records.values()) {
      const standingIn = record.frame === frame && record.showsLook
      if (record.drawn && !standingIn && lookReaches(record.drawn, texture)) record.drawn.canStandIn = false
      if (record.pending && lookReaches(record.pending, texture)) record.pending.canStandIn = false
    }
  }

  // 'assigned': the page still shows it, which only the page can end.
  // 'held': the canvas still draws it while a build runs.
  const reachOf = (texture: THREE.Texture): 'assigned' | 'held' | null => {
    let held = false
    for (const [scene, record] of draws.scenes) {
      if (sceneReaches(scene, texture)) return 'assigned'
      let sampled = false
      scene.traverse((object) => {
        if (sampled) return
        if (object instanceof THREE.SpotLight && object.map === texture) sampled = true
        else if (materialsOf(object).some((material) => materialReaches(material, texture))) sampled = true
      })
      if (sampled) return 'assigned'
      if (record.state?.environment === texture) held = true
    }
    for (const record of draws.records.values()) {
      if (lookReaches(record.drawn, texture) || lookReaches(record.pending, texture)) held = true
    }
    if (draws.presenterMaterials().some((material) => materialReaches(material, texture))) held = true
    if (draws.runningBuilds().some(({ material, environment }) => environment === texture || materialReaches(material, texture))) held = true
    return held ? 'held' : null
  }

  return {
    get waiting(): number {
      return waiting.size
    },
    add(release: TextureRelease): void {
      waiting.add({ release, bundlesTold: false, warned: false })
      draws.requestDraw()
    },
    /** At the end of a frame in which the canvas drew, free each waiting texture nothing reaches any more. */
    settle(frame: number): void {
      for (const entry of [...waiting]) {
        const { texture } = entry.release
        letGo(texture, frame)
        const reach = reachOf(texture)
        if (reach === 'assigned' && !entry.warned && isDevelopmentRuntime()) {
          entry.warned = true
          import('./surfaceCanvasDiagnostics').then((diagnostics) => diagnostics.reportReleasedTextureInUse()).catch(reportError)
        }
        if (reach) continue
        if (!entry.bundlesTold) {
          entry.bundlesTold = true
          for (const scene of draws.scenes.keys()) {
            scene.traverse((object) => {
              if (object instanceof BundleGroup) bundlesToRecord.add(object)
            })
          }
        }
        if (bundlesToRecord.size > 0) {
          draws.requestDraw()
          continue
        }
        waiting.delete(entry)
        entry.release.free()
      }
    },
    /**
     * Tell each bundle a release waits on to record again, once no build
     * runs: recorded while builds ran, a bundle replayed a blank output in
     * every later frame (surfaceHold.ts, HeldObject.bundle).
     */
    recordBundles(settled: boolean): void {
      if (!settled) return
      for (const bundle of bundlesToRecord) bundle.needsUpdate = true
      bundlesToRecord.clear()
    },
    /** Every release still waiting, handed back when the compiler goes. */
    take(): TextureRelease[] {
      const releases = [...waiting].map((entry) => entry.release)
      waiting.clear()
      bundlesToRecord.clear()
      return releases
    },
  }
}
