import { describe, expect, it, vi } from 'vitest'
import * as THREE from 'three'
import { WebGPURenderer } from 'three/webgpu'
import { prebuildPipelines } from './surfaceDrawPipelines'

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
