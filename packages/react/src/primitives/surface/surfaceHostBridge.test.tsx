// @vitest-environment happy-dom
import { act, createElement as h } from 'react'
import { advance, createRoot, unmountComponentAtNode } from '@react-three/fiber'
import * as THREE from 'three'
import { WebGPURenderer } from 'three/webgpu'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { SurfaceHostBridge } from './surfaceHostBridge'
import { releaseWhenUndrawn, surfaceCompilerOf } from './surfaceCompiled'
import { createSurfaceHost, type SurfaceHost } from './surfaceHostRegistry'
import type { CanvasDrawReport } from './surfaceCanvasLoading'
import { withinBakeScope } from './surfaceBakeScope'

Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true)
Reflect.set(document, 'getAnimations', () => [])

const canvases: HTMLCanvasElement[] = []

beforeEach(() => {
  vi.stubGlobal('reportError', (error: Error) => { throw error })
})

afterEach(async () => {
  for (const canvas of canvases.splice(0)) {
    await act(async () => unmountComponentAtNode(canvas))
  }
  vi.unstubAllGlobals()
})

class CountingRenderer extends WebGPURenderer {
  draws = 0
  clears = 0
  override render(..._drawn: Parameters<WebGPURenderer['render']>) {
    this.draws++
  }
  override clear(..._cleared: Parameters<WebGPURenderer['clear']>) {
    this.clears++
  }
  override setSize() {
    return this
  }
  override setPixelRatio() {}
}

const drawReport: CanvasDrawReport = { drew() {}, complete: () => true, reset() {}, subscribe: () => () => {} }

async function mountBridge(host: SurfaceHost) {
  const canvas = document.createElement('canvas')
  document.body.append(canvas)
  canvases.push(canvas)
  const renderer = new CountingRenderer({ canvas })
  const root = createRoot(canvas)
  await root.configure({ gl: renderer, frameloop: 'never', size: { width: 64, height: 64, top: 0, left: 0 } })
  const bridge = (current: SurfaceHost) =>
    h(SurfaceHostBridge, { host: current, frameloop: 'never', onRendererLost() {}, onDisplayScale() {}, displaySized: false, drawReport })
  await act(async () => root.render(bridge(host)))
  return { renderer, rerender: (next: SurfaceHost) => act(async () => root.render(bridge(next))) }
}

it('gives the canvas the pointerdown Safari leaves out after a select has closed its list', async () => {
  await mountBridge(createSurfaceHost())
  const heard: string[] = []
  const [canvas] = canvases
  if (!canvas) throw new Error('no canvas')
  for (const type of ['pointerdown', 'pointermove']) canvas.addEventListener(type, ({ isTrusted }) => heard.push(`${type} from ${isTrusted ? 'the browser' : 'Munari'}`))
  const send = (type: string, target: Element, button: number, buttons: number) => {
    const event = new PointerEvent(type, { bubbles: true, pointerId: 1, pointerType: 'mouse', isPrimary: true, button, buttons })
    Object.defineProperty(event, 'isTrusted', { value: true })
    target.dispatchEvent(event)
  }

  send('pointerdown', document.body, 0, 1)
  send('pointermove', document.body, -1, 0)
  send('pointermove', canvas, 0, 1)
  expect(heard).toEqual(['pointerdown from Munari', 'pointermove from the browser'])

  heard.length = 0
  send('pointermove', canvas, 2, 3)
  send('pointermove', canvas, 2, 1)
  send('pointerup', canvas, 0, 0)
  send('pointermove', canvas, 0, 1)
  send('pointermove', canvas, -1, 0)
  send('pointermove', canvas, 2, 3)
  send('pointermove', canvas, 2, 1)
  expect(heard).toEqual(Array(6).fill('pointermove from the browser'))
})

it('keeps one compiler for the renderer when the canvas host changes', async () => {
  const { renderer, rerender } = await mountBridge(createSurfaceHost())
  const compiler = surfaceCompilerOf(renderer)
  expect(compiler).not.toBeNull()
  await rerender(createSurfaceHost())
  expect(surfaceCompilerOf(renderer)).toBe(compiler)
})

it('sends a bake scope\'s renders and clears straight to three, past the before-draw listeners', async () => {
  const host = createSurfaceHost()
  const { renderer } = await mountBridge(host)
  const listened: THREE.Object3D[] = []
  host.registerBeforeDraw((scene) => listened.push(scene))
  const scene = new THREE.Scene()
  const camera = new THREE.PerspectiveCamera()
  const target = new THREE.RenderTarget(4, 4)
  const discarded: THREE.RenderTarget[] = []
  const discard = host.discardTargetPresentations.bind(host)
  host.discardTargetPresentations = (each) => {
    discarded.push(each)
    discard(each)
  }

  renderer.setRenderTarget(target)
  withinBakeScope(renderer, () => {
    renderer.render(scene, camera)
    renderer.clear()
  })
  expect({ listened: listened.length, discarded: discarded.length, draws: renderer.draws, clears: renderer.clears }).toEqual({ listened: 0, discarded: 0, draws: 1, clears: 1 })

  renderer.render(scene, camera)
  renderer.clear()
  renderer.setRenderTarget(null)
  expect({ listened: listened.length, discarded: discarded.length }).toEqual({ listened: 1, discarded: 1 })
})

it('frees a released texture at the end of the next frame the canvas draws', async () => {
  vi.stubGlobal('GPUDevice', class {})
  const { renderer } = await mountBridge(createSurfaceHost())
  const free = vi.fn()
  releaseWhenUndrawn(renderer, { texture: new THREE.Texture(), free })
  const freedBeforeFrame = free.mock.calls.length
  await act(async () => advance(performance.now()))
  expect([freedBeforeFrame, free.mock.calls.length]).toEqual([0, 1])
})
