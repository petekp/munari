// Hold object keys — whether a change to an object's own pipeline state,
// rather than its material's, reaches a SurfaceCanvas draw without a
// blocking pipeline build, and whether a held InstancedMesh or Sprite draws
// its own per-object values once its look is built.
//
// The page arms after <Loading> reports the canvas loaded, changes the
// object at armed frame 1, and records each armed frame: the pipelines three
// asked the device for while that frame drew, the frame's interval, and the
// canvas pixels read back in the same task as the draw.
//
// Ownership: this page records; run.mjs judges.

import { useMemo } from 'react'
import { createRoot } from 'react-dom/client'
import { useFrame } from '@react-three/fiber'
import { MeshBasicNodeMaterial, MeshPhysicalNodeMaterial, SpriteNodeMaterial, WebGPURenderer } from 'three/webgpu'
import { float, vec3 } from 'three/tsl'
import * as THREE from 'three'
import { Loading, SurfaceCanvas } from '@petepetrash/munari'

const query = new URLSearchParams(location.search)
const mode = query.get('mode') ?? 'mirror'
// A literal unique to this load in the box's shaders, so no shader cache
// from an earlier run holds them and every run compiles them cold.
const nonce = Number(query.get('nonce') ?? 0)
const ARMED_FRAMES = 40
const CAPTURED_FRAMES = 6
const SIZE = 256

interface Sample {
  readonly frame: number
  readonly intervalMs: number
  readonly drawMs: number
  readonly readMs: number
  readonly pixels: Record<string, number[]>
  readonly capture: string | null
}

declare global {
  interface Window {
    __holdPipelines: { kind: 'blocking'; frame: number }[]
    __holdFrame: number
    __holdObjectKeys: { result(): { mode: string; backend: string; samples: Sample[]; complete: boolean } }
  }
}

const samples: Sample[] = []
let backend = 'unknown'
let loaded = false
let frames = 0
let armed = false
let armedFrames = 0
let last = 0

const readback = document.createElement('canvas')
readback.width = readback.height = SIZE
const readbackContext = (() => {
  const context = readback.getContext('2d', { willReadFrequently: true })
  if (!context) throw new Error('readback context unavailable')
  return context
})()

// Where each mode's object is drawn, in canvas pixels.
const MOVES = mode === 'instanced' || mode === 'sprite'
const POINTS: Record<string, readonly [number, number]> = MOVES ? { left: [84, 128], right: [172, 128] } : { center: [128, 128] }

function read(renderer: WebGPURenderer, capture: boolean): Pick<Sample, 'pixels' | 'capture' | 'readMs'> {
  const start = performance.now()
  readbackContext.clearRect(0, 0, SIZE, SIZE)
  readbackContext.drawImage(renderer.domElement, 0, 0)
  const pixels = Object.fromEntries(Object.entries(POINTS).map(([name, [x, y]]) => [name, Array.from(readbackContext.getImageData(x, y, 1, 1).data)]))
  const readMs = performance.now() - start
  return { pixels, readMs, capture: capture ? readback.toDataURL('image/png') : null }
}

// The object's world x before and after the change; ±0.8 at z = 0 lands on
// the left and right points under the default camera at z = 3.
const MOVED_X = { before: -0.8, after: 0.8 }
const SPRITE_SCALE = 0.5

function Probe() {
  const object = useMemo(() => {
    if (mode === 'instanced') {
      const instanced = new THREE.InstancedMesh(new THREE.PlaneGeometry(0.5, 0.5), new MeshBasicNodeMaterial({ color: '#ffffff' }), 1)
      instanced.setMatrixAt(0, new THREE.Matrix4().makeTranslation(MOVED_X.before, 0, 0))
      instanced.setColorAt(0, new THREE.Color('#ff0000'))
      instanced.frustumCulled = false
      return instanced
    }
    if (mode === 'sprite') {
      const sprite = new THREE.Sprite(new SpriteNodeMaterial({ color: '#ff0000' }))
      sprite.position.x = MOVED_X.before
      sprite.scale.setScalar(SPRITE_SCALE)
      return sprite
    }
    const material = new MeshPhysicalNodeMaterial({ color: '#3080ff', roughness: 0.4, clearcoat: 1, sheen: 1, vertexColors: true })
    material.emissiveNode = vec3(float(nonce / 1e9))
    const box = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), material)
    box.rotation.set(0.4, 0.6, 0)
    return box
  }, [])
  const lights = useMemo(() => {
    const group = new THREE.Group()
    const sun = new THREE.DirectionalLight('#ffffff', 2)
    sun.position.set(2, 3, 4)
    group.add(new THREE.AmbientLight('#ffffff', 0.4), sun)
    return group
  }, [])
  useFrame(({ gl, scene, camera }) => {
    if (!(gl instanceof WebGPURenderer)) throw new Error('SurfaceCanvas did not supply a WebGPURenderer')
    backend = 'isWebGPUBackend' in gl.backend && gl.backend.isWebGPUBackend === true ? 'webgpu' : 'webgl2'
    const now = performance.now()
    const intervalMs = last === 0 ? 0 : now - last
    last = now
    if (samples.length >= ARMED_FRAMES) {
      gl.render(scene, camera)
      return
    }
    frames++
    // Reading back before arming pays the readback's first-use cost, which
    // otherwise lands on the change frame and hides up to 30 ms there.
    if (!armed) {
      gl.render(scene, camera)
      read(gl, false)
      armed = frames >= 20 && loaded
      return
    }
    armedFrames++
    if (armedFrames === 1) change(object)
    window.__holdFrame = armedFrames
    const drawStart = performance.now()
    gl.render(scene, camera)
    const drawMs = performance.now() - drawStart
    window.__holdFrame = -1
    samples.push({ frame: armedFrames, intervalMs, drawMs, ...read(gl, armedFrames <= CAPTURED_FRAMES) })
  }, 1)
  return (
    <>
      <primitive object={lights} />
      <primitive object={object} />
    </>
  )
}

function change(object: THREE.Object3D) {
  if (mode === 'mirror' || mode === 'geometry') object.visible = false
  if (mode === 'mirror' && object instanceof THREE.Mesh) object.scale.x = -1
  // A color attribute under a material with vertexColors changes the
  // shaders, not only the node build. three rebuilds an object's node build
  // for a new attribute set only on a material update.
  if (mode === 'geometry' && object instanceof THREE.Mesh && object.material instanceof THREE.Material) {
    const geometry = new THREE.BoxGeometry(1, 1, 1)
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(geometry.getAttribute('position').count * 3).fill(1), 3))
    object.geometry = geometry
    object.material.needsUpdate = true
  }
  if (mode === 'instanced' && object instanceof THREE.InstancedMesh) {
    object.setMatrixAt(0, new THREE.Matrix4().makeTranslation(MOVED_X.after, 0, 0))
    object.setColorAt(0, new THREE.Color('#00ff00'))
    object.instanceMatrix.needsUpdate = true
    if (object.instanceColor) object.instanceColor.needsUpdate = true
  }
  // three offsets a sprite by (0.5 - center) of its scale, so this center
  // moves it from the left point to the right one.
  if (mode === 'sprite' && object instanceof THREE.Sprite) object.center.set(0.5 - (MOVED_X.after - MOVED_X.before) / SPRITE_SCALE, 0.5)
}

window.__holdObjectKeys = { result: () => ({ mode, backend, samples, complete: samples.length >= ARMED_FRAMES }) }

const root = document.getElementById('root')
if (!root) throw new Error('#root missing')
createRoot(root).render(
  <Loading onLoaded={() => { loaded = true }}>
    <SurfaceCanvas id="hold-object-keys" frameloop="always" softwareRendering="allow" dpr={1} camera={{ position: [0, 0, 3] }} gl={{ alpha: true, antialias: false }}>
      <Probe />
    </SurfaceCanvas>
  </Loading>,
)
