// @vitest-environment happy-dom
import { act, createElement as h } from 'react'
import { createRoot, extend, unmountComponentAtNode } from '@react-three/fiber'
import * as THREE from 'three'
import { WebGPURenderer } from 'three/webgpu'
import { afterEach, expect, it } from 'vitest'
import { SurfacePrewarm } from './SurfacePrewarm'
import { installSurfaceCompiler } from './surfaceCompiled'
import type { SurfaceCompiler } from './surfaceCompilerTypes'

extend({ Group: THREE.Group, Mesh: THREE.Mesh })
Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true)

const canvases: HTMLCanvasElement[] = []

afterEach(async () => {
  for (const canvas of canvases.splice(0)) {
    await act(async () => unmountComponentAtNode(canvas))
  }
})

class CountingRenderer extends WebGPURenderer {
  draws = 0
  override render() {
    this.draws++
  }
  override setSize() {
    return this
  }
  override setPixelRatio() {}
}

function recordingCompiler(renderer: CountingRenderer) {
  const startedAtDraw: number[] = []
  const compiler: SurfaceCompiler = {
    compile() {
      throw new Error('Surface.Prewarm compiled its stand-in as a presenter, which counts as held back until adopted')
    },
    prewarm() {
      startedAtDraw.push(renderer.draws)
      return { ready: Promise.resolve(), release() {} }
    },
    start() {},
    hold: () => () => {},
    adopt() {},
    holding: () => 0,
    draw: (render) => render(),
    releaseTexture() {},
    frameEnded() {},
    drewObjects: () => false,
    heldEnvironment: () => undefined,
    dispose: () => [],
  }
  return { compiler, startedAtDraw }
}

it('starts one build per drawn frame on a demand canvas and reports ready after the last', async () => {
  const canvas = document.createElement('canvas')
  document.body.append(canvas)
  canvases.push(canvas)
  const renderer = new CountingRenderer({ canvas })
  const { compiler, startedAtDraw } = recordingCompiler(renderer)
  installSurfaceCompiler(renderer, compiler)
  let readyCalls = 0
  const root = createRoot(canvas)
  await act(async () => {
    await root.configure({ gl: renderer, frameloop: 'demand', size: { width: 100, height: 100, top: 0, left: 0 } })
  })
  await act(async () => {
    root.render(
      h(
        SurfacePrewarm,
        { onReady: () => readyCalls++ },
        [0, 1, 2].map((key) => h('mesh', { key, geometry: new THREE.PlaneGeometry(), material: new THREE.MeshBasicMaterial() })),
      ),
    )
  })
  await act(() => new Promise((resolve) => setTimeout(resolve, 300)))
  expect(startedAtDraw).toHaveLength(3)
  expect(new Set(startedAtDraw).size).toBe(3)
  expect(readyCalls).toBe(1)
})
