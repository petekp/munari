// Lamp state — the light pool's and the lantern's scenes, cameras and draw
// slots, which LampApp creates once and its renderer effects fill in.

import * as THREE from 'three'
import { createLampLightMaterial, type LampLight } from './lampNodes'
import { createLampLantern, type LampLantern } from './lampLantern'
import type { LampTuning } from './lampTuning'
import type { Point } from './lampLanternView'

export interface LampState {
  scene: THREE.Scene
  camera: THREE.OrthographicCamera
  light: LampLight
  mesh: THREE.Mesh<THREE.PlaneGeometry, LampLight['material']>
  width: number
  height: number
  maskTexture: THREE.CanvasTexture | null
  /** lampPos: the flame's own projected screen position (drives light falloff and shadow direction). basePos: the drag anchor (drives the contact shadow only). flicker: the light pool's brightness multiplier for this frame. tuning: this frame's live tuning values. */
  draw: (lampPos: Point, basePos: Point, flicker: number, tuning: LampTuning) => void
  start: () => void
  stop: () => void
}

export function createLampState(): LampState {
  const scene = new THREE.Scene()
  // The quad spans the whole clip volume; this camera never moves.
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1)
  const light = createLampLightMaterial()
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), light.material)
  mesh.frustumCulled = false
  scene.add(mesh)
  return {
    scene,
    camera,
    light,
    mesh,
    width: 0,
    height: 0,
    maskTexture: null,
    draw: () => {},
    start: () => {},
    stop: () => {},
  }
}

export interface LanternState {
  scene: THREE.Scene
  camera: THREE.PerspectiveCamera
  lantern: LampLantern
  width: number
  height: number
  /** Renders the frame and returns the flame's own projected screen position, for the shadow shader's lampPos. */
  draw: (lamp: Point, tuning: LampTuning) => Point
}

export function createLanternState(): LanternState {
  const scene = new THREE.Scene()
  const camera = new THREE.PerspectiveCamera(50, 1, 1, 4000)
  const lantern = createLampLantern()
  scene.add(lantern.group)
  // PMREM/RoomEnvironment (installed once the renderer starts) supplies the
  // steel specular IBL; this dim cool hemisphere fills the underside where the
  // room env's lights do not reach.
  scene.add(new THREE.HemisphereLight(0x9fb4c9, 0x0c0c0d, 0.25))
  return {
    scene,
    camera,
    lantern,
    width: 0,
    height: 0,
    draw: () => ({ x: 0, y: 0 }),
  }
}
