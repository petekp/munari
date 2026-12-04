import { describe, expect, it, vi } from 'vitest'
import * as THREE from 'three'
import { WebGPURenderer } from 'three/webgpu'
import { prebuildPipelines } from './surfaceDrawPipelines'
import { createOutputRest } from './surfaceOutputRest'

function sceneWithMorph(name: 'position' | 'normal'): THREE.Scene {
  const geometry = new THREE.PlaneGeometry()
  geometry.morphAttributes[name] = [geometry.getAttribute('position').clone()]
  const scene = new THREE.Scene()
  scene.add(new THREE.Mesh(geometry, new THREE.MeshBasicMaterial()))
  return scene
}

function sceneWithVolume(wrapR: THREE.Wrapping): THREE.Scene {
  const volume = new THREE.Data3DTexture(new Uint8Array(8), 2, 2, 2)
  volume.wrapR = wrapR
  const scene = new THREE.Scene()
  scene.add(new THREE.Mesh(new THREE.PlaneGeometry(), new THREE.MeshBasicMaterial({ map: volume })))
  return scene
}

describe('prebuildPipelines', () => {
  it('keeps the canvas output restored when an offscreen bake finishes afterwards', async () => {
    const target = new THREE.RenderTarget(64, 64, { colorSpace: THREE.LinearSRGBColorSpace })
    const camera = new THREE.PerspectiveCamera()
    const scene = new THREE.Scene()
    let activeTarget: THREE.RenderTarget | null = null
    let signalCompiling = () => {}
    const compiling = new Promise<void>((resolve) => { signalCompiling = resolve })
    let finishCompile = () => {}
    const compileDone = new Promise<void>((resolve) => { finishCompile = resolve })
    const displayed: [string, THREE.ToneMapping][] = []
    let colorSpace: string = THREE.SRGBColorSpace
    let toneMapping: THREE.ToneMapping = THREE.ACESFilmicToneMapping
    let outputWrites = 0
    const renderer = Object.assign(Object.create(WebGPURenderer.prototype), {
      backend: { device: {} },
      init: async () => {},
      initRenderTarget: () => {},
      getRenderTarget: () => activeTarget,
      render: () => { displayed.push([renderer.outputColorSpace, renderer.toneMapping]) },
      clear: () => {},
      compileAsync: () => {
        expect(activeTarget?.texture.colorSpace).toBe(THREE.LinearSRGBColorSpace)
        signalCompiling()
        return compileDone
      },
    })
    Object.defineProperties(renderer, {
      isOutputTarget: { get: () => activeTarget === null },
      outputColorSpace: { get: () => colorSpace, set: (next: string) => { colorSpace = next; outputWrites++ } },
      toneMapping: { get: () => toneMapping, set: (next: THREE.ToneMapping) => { toneMapping = next; outputWrites++ } },
    })
    const rest = createOutputRest(renderer)
    rest.started()
    rest.draw(() => renderer.render(scene, camera))
    expect(renderer.outputColorSpace).toBe(THREE.LinearSRGBColorSpace)
    const writesBeforeBake = outputWrites

    const bake = prebuildPipelines(renderer, () => {
      activeTarget = target
      renderer.render(scene, camera)
      activeTarget = null
    })
    await compiling
    const writesDuringBake = outputWrites - writesBeforeBake
    rest.settled()
    const writesAfterCanvasRestore = outputWrites
    renderer.render(scene, camera)
    finishCompile()
    await bake
    renderer.render(scene, camera)
    expect(displayed).toEqual(Array.from({ length: 3 }, () => [THREE.SRGBColorSpace, THREE.ACESFilmicToneMapping]))
    expect(writesDuringBake).toBe(0)
    expect(outputWrites).toBe(writesAfterCanvasRestore)
  })

  it('uses the rehearsed settings for an explicit screen output target and restores the caller settings', async () => {
    const screen = new THREE.RenderTarget(16, 16, { colorSpace: THREE.LinearSRGBColorSpace })
    const scene = new THREE.Scene()
    const camera = new THREE.PerspectiveCamera()
    let signalCompiling = () => {}
    const compiling = new Promise<void>((resolve) => { signalCompiling = resolve })
    let finishCompile = () => {}
    const compileDone = new Promise<void>((resolve) => { finishCompile = resolve })
    const renderer = Object.assign(Object.create(WebGPURenderer.prototype), {
      backend: { device: {} },
      init: async () => {},
      initRenderTarget: () => {},
      getRenderTarget: () => screen,
      toneMapping: THREE.ACESFilmicToneMapping,
      outputColorSpace: THREE.SRGBColorSpace,
      render: () => {},
      clear: () => {},
      compileAsync: () => { signalCompiling(); return compileDone },
    })
    Object.defineProperty(renderer, 'isOutputTarget', { value: true })
    const build = prebuildPipelines(renderer, () => {
      renderer.toneMapping = THREE.NoToneMapping
      renderer.outputColorSpace = THREE.LinearSRGBColorSpace
      renderer.render(scene, camera)
      renderer.toneMapping = THREE.ACESFilmicToneMapping
      renderer.outputColorSpace = THREE.SRGBColorSpace
    })
    await compiling
    expect(renderer.toneMapping).toBe(THREE.NoToneMapping)
    expect(renderer.outputColorSpace).toBe(THREE.LinearSRGBColorSpace)
    finishCompile()
    await build
    expect(renderer.toneMapping).toBe(THREE.ACESFilmicToneMapping)
    expect(renderer.outputColorSpace).toBe(THREE.SRGBColorSpace)
  })

  it('builds renders with equal pipeline keys once and keeps wrapR and morph target changes apart', async () => {
    const compileAsync = vi.fn<(scene: THREE.Object3D) => Promise<void>>(async () => {})
    const renderer = Object.assign(Object.create(WebGPURenderer.prototype), {
      backend: { device: {} },
      init: async () => {},
      getRenderTarget: () => null,
      toneMapping: THREE.NoToneMapping,
      outputColorSpace: THREE.SRGBColorSpace,
      render: () => {},
      clear: () => {},
      compileAsync,
    })
    const camera = new THREE.PerspectiveCamera()
    const clamped = sceneWithVolume(THREE.ClampToEdgeWrapping)
    const clampedAgain = sceneWithVolume(THREE.ClampToEdgeWrapping)
    const repeated = sceneWithVolume(THREE.RepeatWrapping)
    const morphedPosition = sceneWithMorph('position')
    const morphedNormal = sceneWithMorph('normal')

    await prebuildPipelines(renderer, () => {
      renderer.render(clamped, camera)
      renderer.render(clampedAgain, camera)
      renderer.render(repeated, camera)
      renderer.render(morphedPosition, camera)
      renderer.render(morphedNormal, camera)
    })

    expect(compileAsync.mock.calls.map(([scene]) => scene)).toEqual([clamped, repeated, morphedPosition, morphedNormal])
  })
})
