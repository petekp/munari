// Finish panel — the studio's bright panel, reflected in a three.js finish.
//
// The law: the panel is worked out for each pixel from the reflected ray, so
// moving it writes uniforms and bakes nothing. Roughness blurs it by the
// share of a GGX lobe that falls on it, which spreads the panel as it dims
// it: a satin body shows a broad glow and a lacquer a sharp window. The lobe
// is taken round, as three's baked room takes it.
//
// Its own chunk, loaded when a canvas first has a panel (finishRig.tsx).
//
// Ownership: this module owns the nodes and their uniforms. reflectedPanel.ts
// resolves the values, finishLightingModel.ts adds the result to the light the
// body and the coat reflect, and packages/cli/src/reflectedPanelAuthor.ts
// works out the same panel for /gpu.

import * as THREE from 'three'
import type { Node } from 'three/webgpu'
import { dot, float, fwidth, max, mix, normalize, positionViewDirection, pow4, reflect, smoothstep, sqrt, uniform, vec2 } from 'three/tsl'

import { notePlaceRead } from './canvasScroll'
import { resolvePanel } from './reflectedPanel'
import type { ReflectedPanel } from './surfaceLight'
import type { SurfaceRenderFrame } from './surfaceFrame'

// A GGX lobe's half width on the panel's plane is this times roughness² / (1 +
// roughness²) where the ray meets the panel's center. Against sampled lobes
// the panel is off by 0.021 of its brightness, rms, over sizes from 6 × 50 to
// 100 × 60 degrees, roughness 0.06 to 0.8 and softness 0, 0.4 and 1 (2026-12-26).
const LOBE_SPREAD = 2
// How much sooner a lobe hides the fade's shape than its width does, by the
// same comparison.
const FADE_HIDDEN = 4

/** What a canvas's finishes read to reflect its panel. */
export interface FinishPanel {
  /** Write how the panel looks and where it stands, as `frame`'s camera sees it. */
  place(panel: ReflectedPanel, frame: SurfaceRenderFrame): void
  /** The panel as a surface with this view-space normal and roughness reflects it, linear light. */
  reflected(normal: Node<'vec3'>, roughness: Node<'float'>): Node<'vec3'>
}

/** The lobe's share on the lit side of an edge `x` away that fades over `fade` to each side. */
function litShare(x: Node<'float'>, fade: Node<'float'>, spread: Node<'float'>): Node<'float'> {
  const near = x.add(fade)
  const far = x.sub(fade)
  const spread2 = spread.mul(spread)
  const share = x.div(sqrt(near.mul(near).add(spread2)).add(sqrt(far.mul(far).add(spread2)))).add(0.5)
  // The fade alone is a straight ramp, whose ends show as lines unless eased.
  return mix(share, smoothstep(float(0), float(1), share), fade.div(fade.add(spread.mul(FADE_HIDDEN))))
}

/** CSS px from `camera` to the page, for a canvas `height` CSS px tall; null for an orthographic camera. */
function pageDistance(camera: THREE.Camera, height: number): number | null {
  return camera instanceof THREE.PerspectiveCamera ? height / 2 / Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2) : null
}

export function createFinishPanel(): FinishPanel {
  // The page's axes are the camera's, so these are view-space vectors.
  const right = uniform(new THREE.Vector3(1, 0, 0))
  const up = uniform(new THREE.Vector3(0, 1, 0))
  const toward = uniform(new THREE.Vector3(0, 0, 1))
  const half = uniform(new THREE.Vector2())
  const fade = uniform(0)
  const radiance = uniform(new THREE.Vector3())
  const within = (x: Node<'float'>, halfSize: Node<'float'>, spread: Node<'float'>) =>
    litShare(x.add(halfSize), fade, spread).sub(litShare(x.sub(halfSize), fade, spread))
  return {
    place(given, frame) {
      const rect = frame.canvas.getBoundingClientRect()
      notePlaceRead(frame.canvas)
      // A canvas without a height has nothing to measure a light's place against.
      if (rect.height <= 0) return
      const distance = pageDistance(frame.camera, rect.height)
      const panel = resolvePanel(given, rect, distance === null ? null : { x: 0, y: 0, distance })
      right.value.set(...panel.right)
      up.value.set(...panel.up)
      toward.value.set(...panel.toward)
      half.value.set(panel.halfWidth, panel.halfHeight)
      fade.value = panel.fade
      radiance.value.set(...panel.radiance)
    },
    reflected(normal, roughness) {
      const mirrored = reflect(positionViewDirection.negate(), normal)
      // As three reads its baked room: a rough body leans toward its normal.
      const ray = normalize(mix(mirrored, normal, pow4(roughness)))
      const roughness2 = roughness.mul(roughness)
      const lobe = roughness2.mul(LOBE_SPREAD).div(roughness2.add(1))
      const ahead = dot(ray, toward)
      const onPanel = vec2(dot(ray, right), dot(ray, up)).div(max(ahead, float(1e-3)))
      // The plane meets a lobe at a slant away from the panel's center. A
      // rounded edge turns the ray by degrees between two pixels, so a pixel
      // also blurs over the rays it covers.
      const spread = lobe.mul(onPanel.mul(onPanel).add(1)).add(fwidth(onPanel).mul(0.5))
      // The plane also meets rays that point away from the panel.
      const facing = ahead.mul(10).saturate()
      return radiance.mul(within(onPanel.x, half.x, spread.x).mul(within(onPanel.y, half.y, spread.y)).mul(facing))
    },
  }
}
