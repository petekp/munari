// Surface scene records — what the compiler knows of each scene a
// SurfaceCanvas draws: the state its latest screen draw was held against,
// and the frame it was last drawn in.
//
// The law: a record is kept per scene, because a frame can draw several
// scenes, and frames are counted only when the canvas drew to the screen,
// so an idle demand canvas does not advance them. A release waits on these
// frames (decisions.md #134).
//
// The fault, found in the environment design review (2026-12-16): the
// compiler kept one drawn scene per renderer, so a second scene drawn in
// the same frame replaced the first one's state, and a release could not
// tell which scene still drew a texture.
//
// Ownership: surfaceCompile.ts notes draws and ends frames;
// surfaceTextureRelease.ts reads the records.

import type * as THREE from 'three'
import { UNSEEN_MS, sceneStateOf, type SceneRecord, type SceneState } from './surfaceHold'

export interface SceneRecords {
  readonly all: Map<THREE.Scene, SceneRecord>
  /** The frame now running, counted in frames the canvas drew to the screen. */
  readonly frame: number
  recordOf(scene: THREE.Scene, now: number): SceneRecord
  /** The scene was drawn now, to the screen or into a target. */
  noteDrawn(scene: THREE.Scene, now: number, toScreen: boolean): SceneRecord
  /** How long the scene has waited to show the state `signature` names, in ms. Another state starts the wait over. */
  waitedFor(record: SceneRecord, signature: string, now: number): number
  /** A draw of the scene included an object. */
  noteObjectsDrawn(scene: THREE.Scene): void
  drewObjects(scene: THREE.Scene): boolean
  /** The environment the scene's latest screen draw was held against; undefined before one. */
  heldEnvironment(scene: THREE.Scene): THREE.Texture | null | undefined
  stateOf(scene: THREE.Scene): SceneState
  /** Forget scenes unseen for UNSEEN_MS. */
  sweep(now: number): void
  /** End the frame; returns it if the canvas drew to the screen in it, else null. */
  endFrame(): number | null
  clear(): void
}

export function createSceneRecords(shadowsEnabled: () => boolean): SceneRecords {
  const all = new Map<THREE.Scene, SceneRecord>()
  // Kept apart from the records, which forget a scene unseen for
  // UNSEEN_MS: a scene that drew objects once must never count as undrawn,
  // or a new environment claim would replace drawn content with an
  // unbaked atlas (decisions.md #135).
  const drewObjectsOnce = new WeakSet<THREE.Scene>()
  let frame = 0
  let drewThisFrame = false
  const recordOf = (scene: THREE.Scene, now: number): SceneRecord => {
    let record = all.get(scene)
    if (!record) {
      record = { state: null, next: null, frame: -1, seen: now }
      all.set(scene, record)
    }
    return record
  }
  return {
    all,
    get frame() {
      return frame
    },
    recordOf,
    noteDrawn(scene, now, toScreen) {
      const record = recordOf(scene, now)
      record.frame = frame
      record.seen = now
      if (toScreen) drewThisFrame = true
      return record
    },
    waitedFor(record, signature, now) {
      if (record.next?.signature !== signature) record.next = { signature, askedAt: now }
      return now - record.next.askedAt
    },
    noteObjectsDrawn(scene) {
      drewObjectsOnce.add(scene)
    },
    drewObjects: (scene) => drewObjectsOnce.has(scene),
    heldEnvironment: (scene) => {
      const state = all.get(scene)?.state
      return state ? state.environment : undefined
    },
    stateOf: (scene) => sceneStateOf(scene, shadowsEnabled()),
    sweep(now) {
      for (const [scene, record] of all) if (now - record.seen >= UNSEEN_MS) all.delete(scene)
    },
    endFrame() {
      if (!drewThisFrame) return null
      drewThisFrame = false
      return frame++
    },
    clear() {
      all.clear()
    },
  }
}
