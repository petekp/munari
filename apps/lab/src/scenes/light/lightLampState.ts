// Lamp state — the shadow pass, the bulb pass and the draw-loop handles
// LightLamp keeps outside React, created once per mount.
//
// The law: each pass belongs to the effect that owns its renderer. The
// shadow effect reads the bulb pass only to decide when the opening is
// complete, so the bulb pass records a renderer that could not start
// (`failed`) as well as one that is ready.
//
// Ownership: LightLamp.tsx fills and clears every field; this module only
// declares the shapes and their empty values.

import * as THREE from 'three'
import type { DirectRenderPipeline, WebGPURenderer } from 'three/webgpu'
import type { DrawPipelineWait, RendererFrames } from '@petepetrash/munari/advanced'
import { createLightShadowMaterial, type LightShadowMaterial } from './lightShadowMaterial'
import type { InkMask, Mask } from './lightRelief'
import type { createPaperLighting } from './lightPaperLighting'
import type { LightBulb } from './lightBulb'
import type { LampBackdrop } from './lightLampBackdrop'

interface ShadowPass {
  scene: THREE.Scene
  camera: THREE.OrthographicCamera
  mesh: THREE.Mesh<THREE.PlaneGeometry, LightShadowMaterial>
  ink: { mask: InkMask; texture: THREE.DataTexture; scale: number } | null
  relief: { mask: Mask; texture: THREE.DataTexture } | null
  paper: ReturnType<typeof createPaperLighting>
  layoutCurrent: () => boolean
}

interface BulbPass {
  renderer: WebGPURenderer | null
  pipeline: DirectRenderPipeline | null
  frames: RendererFrames | null
  wait: DrawPipelineWait | null
  /** The bulb's last draw ran, so its pipelines are built. */
  drew: boolean
  scene: THREE.Scene
  camera: THREE.PerspectiveCamera
  bulb: LightBulb | null
  lastFrame: number
  backdrop: LampBackdrop | null
  queued: boolean
  updateViewport: (()=>void) | null
  /** This renderer generation's bulb could not start. */
  failed: boolean
}

interface LightState {
  width: number
  height: number
  shadow: ShadowPass
  bulb: BulbPass
  draw: () => void
  start: () => void
  stop: () => void
}

export function createLightState(): LightState {
  const shadowScene = new THREE.Scene()
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), createLightShadowMaterial())
  mesh.frustumCulled = false
  shadowScene.add(mesh)
  return {
    width: 0,
    height: 0,
    shadow: { scene: shadowScene, camera: new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1), mesh, ink: null, relief: null, paper: null, layoutCurrent: () => false },
    bulb: { renderer: null, pipeline: null, frames: null, wait: null, drew: false, scene: new THREE.Scene(), camera: new THREE.PerspectiveCamera(), bulb: null, lastFrame: 0, backdrop: null, queued: false, updateViewport:null, failed: false },
    draw: () => {},
    start: () => {},
    stop: () => {},
  }
}
