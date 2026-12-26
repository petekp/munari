// Finish edge fade — how far a Surface's edge light has faded in, and where
// the key light stands over the card.
//
// The law: the page copy has no edge light, so the canvas shows none on the
// first frame it presents and none on the last. The crossing's own ramp cannot
// carry that: with no driver it steps from 0 to 1, and a landing hands the
// pixels back without drawing a frame at 0 (crossing.ts). So the light fades
// on a clock of its own, and a landing waits for it to go out. A Surface the
// canvas already presents when its finish mounts, such as a SceneSurface,
// has no page copy to match and starts lit.
//
// Ownership: SurfaceFinishMaterial.tsx steps the fade before each draw and
// writes the uniforms; the store holds the landing.

import * as THREE from 'three'

import type { SurfaceEdgeLight } from './surfaceFinish'
import type { SurfaceRenderFrame } from './surfaceFrame'
import { EDGE_HIGHLIGHT_PX, type EdgeLightUniforms } from './finishUniforms'

// Long enough not to read as a flash, short enough that a landing's wait is
// not felt as a delay. By eye, unmeasured.
const FADE_MS = 180
// A step this long is a stall, which the fade should not jump across.
const LONGEST_STEP_MS = 50
// A landing never waits longer than this, so a mesh that stops drawing
// mid-fade cannot keep its content from the page.
const LONGEST_LANDING_WAIT_MS = 500

export interface EdgeFade {
  /** The light's share this frame, 0 to 1. */
  step(frame: Pick<SurfaceRenderFrame, 'canvasMayDraw' | 'targetInScene' | 'progress' | 'time'>): number
  /** Whether the next frame's share differs. */
  moving(): boolean
  /** Whether a landing has to wait at `now`: the light was on in the last frame drawn. */
  holdsLanding(now: number): boolean
}

export function createEdgeFade(): EdgeFade {
  let level: number | null = null
  let target = 0
  let time = 0
  let waitingSince: number | null = null
  return {
    step(frame) {
      target = frame.canvasMayDraw && frame.targetInScene && frame.progress > 0 ? 1 : 0
      if (level === null) level = target
      else if (!frame.canvasMayDraw) level = 0
      else {
        const change = Math.min(Math.max(frame.time - time, 0), LONGEST_STEP_MS) / FADE_MS
        level = target > level ? Math.min(target, level + change) : Math.max(target, level - change)
      }
      time = frame.time
      if (target === 1) waitingSince = null
      return THREE.MathUtils.smoothstep(level, 0, 1)
    },
    moving: () => level !== null && level !== target,
    holdsLanding(now) {
      if (level === null || level <= 0) return false
      waitingSince ??= now
      return now - waitingSince < LONGEST_LANDING_WAIT_MS
    },
  }
}

const _light = new THREE.Vector3()

/** Write `edgeLight` at `share` of its strength. `key` is null where the canvas has no key light to place. */
export function writeEdgeLight(
  uniforms: EdgeLightUniforms,
  edgeLight: SurfaceEdgeLight,
  share: number,
  frame: SurfaceRenderFrame,
  size: THREE.Vector2,
  key: { readonly position: THREE.Vector3; readonly color: THREE.Color; readonly brightness: number } | null,
): void {
  const strength = key ? share : 0
  uniforms.line.value = Math.max(edgeLight.line ?? 1, 0) * strength
  uniforms.outerGlow.value = Math.max(edgeLight.outerGlow ?? 1, 0) * strength
  uniforms.innerGlow.value = Math.max(edgeLight.innerGlow ?? 1, 0) * strength
  uniforms.highlightLength.value = Math.max(edgeLight.highlightLength ?? EDGE_HIGHLIGHT_PX, 1)
  if (!key) return
  uniforms.power.value = key.brightness
  if (edgeLight.color === undefined) uniforms.color.value.copy(key.color)
  else uniforms.color.value.set(edgeLight.color)
  const { geometry } = frame.mesh
  if (!geometry.boundingBox) geometry.computeBoundingBox()
  const box = geometry.boundingBox
  if (!box) return
  // The key's foot on the card, as a share of the geometry's box, in CSS px.
  frame.mesh.worldToLocal(_light.copy(key.position).applyMatrix4(frame.camera.matrixWorld))
  const width = Math.max(box.max.x - box.min.x, 1e-6)
  const height = Math.max(box.max.y - box.min.y, 1e-6)
  uniforms.light.value.set(
    ((_light.x - (box.min.x + box.max.x) / 2) / width) * size.x,
    (((box.min.y + box.max.y) / 2 - _light.y) / height) * size.y,
  )
}
