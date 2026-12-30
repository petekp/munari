// @vitest-environment happy-dom
import { act, createElement as h, Fragment, type ReactNode } from 'react'
import { _roots, advance, createRoot, events, extend, unmountComponentAtNode, type ThreeEvent } from '@react-three/fiber'
import * as THREE from 'three'
import { WebGPURenderer } from 'three/webgpu'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { SurfaceHostBridge } from './surfaceHostBridge'
import { releaseWhenUndrawn, surfaceCompilerOf } from './surfaceCompiled'
import { createSurfaceHost, type SurfaceHost } from './surfaceHostRegistry'
import { markSurfaceMesh } from './surfaceOcclusion'
import type { CanvasDrawReport } from './surfaceCanvasLoading'
import { withinBakeScope } from './surfaceBakeScope'

extend({ Mesh: THREE.Mesh, Group: THREE.Group, PlaneGeometry: THREE.PlaneGeometry, MeshBasicMaterial: THREE.MeshBasicMaterial })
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

async function mountBridge(host: SurfaceHost, scene: ReactNode = null) {
  const canvas = document.createElement('canvas')
  document.body.append(canvas)
  canvases.push(canvas)
  const renderer = new CountingRenderer({ canvas })
  const root = createRoot(canvas)
  await root.configure({ gl: renderer, events, frameloop: 'never', size: { width: 64, height: 64, top: 0, left: 0 } })
  const bridge = (current: SurfaceHost) =>
    h(Fragment, null, scene, h(SurfaceHostBridge, { host: current, frameloop: 'never', onRendererLost() {}, onDisplayScale() {}, displaySized: false, drawReport }))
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

const hiding = { mesh: { visible: true }, group: { visible: true }, material: { visible: true } }

async function mountCardWithControl(hidden: Partial<typeof hiding>, onControl: (event: ThreeEvent<PointerEvent>) => void = () => {}) {
  const heard: string[] = []
  const { mesh, group, material } = { ...hiding, ...hidden }
  const hears = (name: string, also = onControl) => (event: ThreeEvent<PointerEvent>) => { heard.push(`${name} ${event.nativeEvent.type}`); also(event) }
  const control = h('group', group, h('mesh', { ...mesh, position: [0, 0, 1], onPointerDown: hears('control'), onPointerUp: hears('control') }, h('planeGeometry'), h('meshBasicMaterial', material)))
  const mark = (surface: THREE.Mesh) => markSurfaceMesh(surface, () => ({ raycaster: new THREE.Raycaster() }))
  await mountBridge(createSurfaceHost(), h('mesh', { ref: mark, onPointerDown: hears('content', () => {}) }, h('planeGeometry'), h('meshBasicMaterial'), control))
  const [canvas] = canvases
  const state = canvas && _roots.get(canvas)?.store.getState()
  if (!canvas || !state?.events.handlers) throw new Error('R3F hears no events')
  Object.assign(canvas, { setPointerCapture() {}, releasePointerCapture() {} })
  state.setEvents({ compute: (_event, { raycaster, camera }) => raycaster.setFromCamera(new THREE.Vector2(0, 0), camera) })
  state.scene.updateMatrixWorld()
  const { onPointerDown, onPointerUp } = state.events.handlers
  const send = (type: string, handler: EventListener) => {
    const event = new PointerEvent(type, { pointerId: 1 })
    Object.defineProperty(event, 'target', { value: canvas })
    handler(event)
  }
  return { heard, state, press: () => send('pointerdown', onPointerDown), release: () => send('pointerup', onPointerUp) }
}

it.each([
  ['a drawn control', {}, 'control pointerdown'],
  ['a control that is not visible', { mesh: { visible: false } }, 'content pointerdown'],
  ['a control in a group that is not visible', { group: { visible: false } }, 'content pointerdown'],
  ['a control whose material is not visible', { material: { visible: false } }, 'content pointerdown'],
])('gives a press on %s to the nearest thing drawn there', async (_, hidden, expected) => {
  const { heard, press } = await mountCardWithControl(hidden)
  press()
  expect(heard[0]).toBe(expected)
})

it('leaves out hidden controls when the app sets an event filter later', async () => {
  const { heard, state, press } = await mountCardWithControl({ mesh: { visible: false } })
  const seen: number[] = []
  state.setEvents({ filter: (hits) => { seen.push(hits.length); return hits } })
  press()
  expect(heard).toEqual(['content pointerdown'])
  expect(seen).toEqual([1])
})

const canCapture = (target: EventTarget | null): target is EventTarget & Pick<Element, 'setPointerCapture'> =>
  target !== null && 'setPointerCapture' in target

it('gives the release to a control that captured the pointer and was then hidden', async () => {
  const { heard, press, release } = await mountCardWithControl({}, ({ object, target, nativeEvent, pointerId }) => {
    if (nativeEvent.type !== 'pointerdown' || !canCapture(target)) return
    target.setPointerCapture(pointerId)
    object.visible = false
  })
  press()
  release()
  expect(heard).toContain('control pointerup')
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
