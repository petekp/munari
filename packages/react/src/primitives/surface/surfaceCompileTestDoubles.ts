import * as THREE from 'three'
import { MeshBasicNodeMaterial, WebGPURenderer } from 'three/webgpu'
import type { SurfaceCompilation, SurfaceCompiler } from './surfaceCompile'

export function stubRenderer(compiled: THREE.Object3D[]): WebGPURenderer {
  return Object.assign(Object.create(WebGPURenderer.prototype), {
    shadowMap: { enabled: false },
    toneMapping: THREE.NoToneMapping,
    outputColorSpace: THREE.SRGBColorSpace,
    compileAsync: async (standIn: THREE.Object3D) => {
      standIn.onBeforeRender(Object.create(WebGPURenderer.prototype), new THREE.Scene(), new THREE.PerspectiveCamera(), new THREE.BufferGeometry(), new THREE.MeshBasicMaterial(), new THREE.Group())
      compiled.push(standIn)
    },
  })
}

export async function finish(compiler: SurfaceCompiler, compilation: SurfaceCompilation, scene: THREE.Scene, camera: THREE.Camera) {
  let finished = false
  void compilation.ready.then(() => {
    finished = true
  })
  for (let draw = 0; draw < 10 && !finished; draw++) {
    await new Promise((resolve) => setTimeout(resolve, 0))
    compiler.start(scene, camera)
  }
  if (!finished) throw new Error('the compilation never finished')
}

export function gatedRenderer() {
  const gates = new Map<string, { opened: Promise<void>; open: () => void }>()
  const gateFor = (type: string) => {
    let gate = gates.get(type)
    if (!gate) {
      let open = () => {}
      const opened = new Promise<void>((resolve) => {
        open = resolve
      })
      gate = { opened, open }
      gates.set(type, gate)
    }
    return gate
  }
  const renderer: WebGPURenderer = Object.assign(Object.create(WebGPURenderer.prototype), {
    shadowMap: { enabled: false },
    toneMapping: THREE.NoToneMapping,
    outputColorSpace: THREE.SRGBColorSpace,
    compileAsync: (standIn: THREE.Mesh) => {
      standIn.onBeforeRender(Object.create(WebGPURenderer.prototype), new THREE.Scene(), new THREE.PerspectiveCamera(), new THREE.BufferGeometry(), new THREE.MeshBasicMaterial(), new THREE.Group())
      if (!(standIn.material instanceof THREE.Material)) throw new Error('a stand-in with one material')
      return gateFor(standIn.material.type).opened
    },
  })
  const settle = async (type: string) => {
    gateFor(type).open()
    for (let turn = 0; turn < 5; turn++) await new Promise((resolve) => setTimeout(resolve, 0))
  }
  return { renderer, settle }
}

export function heldBuildsRenderer() {
  const pending: { readonly material: THREE.Material; readonly resolve: () => void }[] = []
  const renderer: WebGPURenderer = Object.assign(Object.create(WebGPURenderer.prototype), {
    shadowMap: { enabled: false },
    toneMapping: THREE.NoToneMapping,
    outputColorSpace: THREE.SRGBColorSpace,
    compileAsync: (standIn: THREE.Mesh) => {
      standIn.onBeforeRender(Object.create(WebGPURenderer.prototype), new THREE.Scene(), new THREE.PerspectiveCamera(), new THREE.BufferGeometry(), new THREE.MeshBasicMaterial(), new THREE.Group())
      const { material } = standIn
      if (!(material instanceof THREE.Material)) throw new Error('a stand-in with one material')
      return new Promise<void>((resolve) => pending.push({ material, resolve }))
    },
  })
  const finishStarted = async (finishes: (material: THREE.Material) => boolean = () => true) => {
    for (const build of pending.filter(({ material }) => finishes(material))) {
      pending.splice(pending.indexOf(build), 1)
      build.resolve()
    }
    for (let turn = 0; turn < 5; turn++) await new Promise((resolve) => setTimeout(resolve, 0))
  }
  return { renderer, finishStarted }
}

export function drawn(compiler: SurfaceCompiler, scene: THREE.Scene, camera: THREE.Camera): void {
  compiler.start(scene, camera)
  compiler.hold(scene, camera)()
}

export function sceneWith(environment: THREE.Texture | null, ...objects: THREE.Object3D[]) {
  const scene = new THREE.Scene()
  scene.environment = environment
  scene.add(...objects)
  return scene
}

export const plane = (material: THREE.Material = new MeshBasicNodeMaterial()) => new THREE.Mesh(new THREE.PlaneGeometry(), material)

export function drawnFrame(compiler: SurfaceCompiler, camera: THREE.Camera, ...scenes: THREE.Scene[]): void {
  for (const scene of scenes) drawn(compiler, scene, camera)
  compiler.frameEnded()
}
