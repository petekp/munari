// @vitest-environment happy-dom

import * as THREE from 'three'
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import { _roots, context, createRoot as createCanvasRoot, type RootState } from '@react-three/fiber'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { CanvasPointerGate } from '../CanvasPointerGate'
import { surfaceHitRegion, surfacePointerRegion, type SurfaceHitRegionState } from './surfaceHitRegion'
import { createSurfaceRoute, type SurfaceRouteStep } from './surfaceNativeRoute'
import { markSurfaceMesh } from './surfaceOcclusion'
import { registerOverlap } from './surfaceOverlap'
import { registerSurfacePlane } from './surfacePlane'

const WIDTH = 320
const HEIGHT = 200
const CENTER = { x: 400, y: 300 }
const REAR_ONLY = { x: 260, y: 300 }

let scene: THREE.Scene
let camera: THREE.PerspectiveCamera
let glCanvas: HTMLCanvasElement
let cleanups: (() => void)[]

beforeEach(() => {
  document.body.innerHTML = ''
  cleanups = []
  scene = new THREE.Scene()
  camera = new THREE.PerspectiveCamera(45, 800 / 600, 1, 5000)
  camera.position.z = 300 / Math.tan((45 * Math.PI) / 360)
  camera.updateMatrixWorld()
  glCanvas = document.createElement('canvas')
  glCanvas.getBoundingClientRect = () => new DOMRect(0, 0, 800, 600)
  document.body.append(glCanvas)
})

afterEach(() => {
  for (const cleanup of cleanups.reverse()) cleanup()
  Reflect.deleteProperty(document, 'elementsFromPoint')
})

interface CardOptions {
  readonly z: number
  readonly x?: number
  readonly hostParent?: HTMLElement
  readonly pointerEvents?: SurfaceRouteStep['pointerEvents']
  readonly raycast?: THREE.Object3D['raycast']
}

function mountCard({ z, x = 0, hostParent = document.body, pointerEvents = 'geometry', raycast }: CardOptions) {
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(WIDTH, HEIGHT), new THREE.MeshBasicMaterial())
  registerSurfacePlane(mesh.geometry)
  mesh.position.set(x, 0, z)
  scene.add(mesh)
  mesh.updateWorldMatrix(true, false)
  const host = document.createElement('canvas')
  const root = document.createElement('div')
  host.append(root)
  hostParent.append(host)

  const route = createSurfaceRoute()
  const region: SurfaceHitRegionState = {
    hears: () => true,
    riding: route.riding,
    authoredRaycast: () => raycast,
    pointerEvents: () => pointerEvents,
    element: () => root,
    radii: () => [0, 0, 0, 0],
    size: () => [WIDTH, HEIGHT],
    canvas: () => glCanvas,
  }
  mesh.raycast = surfaceHitRegion(region)
  const overlapCanvas = { raycaster: new THREE.Raycaster() }
  const heard: string[] = []
  for (const type of ['pointerdown', 'pointerup', 'click']) root.addEventListener(type, () => heard.push(type))
  const rearmed: string[] = []
  const frame = (pointer: SurfaceRouteStep['pointer']) => route.step({
    mesh, camera, glCanvas, host, root, pointer, pointerEvents,
    request: 'auto', capable: true, hearing: true,
    contentWidth: WIDTH, contentHeight: HEIGHT,
    authoredGeometry: false, authoredRaycast: raycast !== undefined,
  }, { closeRelay() {}, rearmRelay: () => rearmed.push('move'), bridgePage() {} }).to
  cleanups.push(
    markSurfaceMesh(mesh, () => overlapCanvas),
    registerOverlap(mesh, {
      takesRay: surfacePointerRegion(region), host: () => host, root: () => root,
      riding: route.riding, relayPress: route.relayPress,
    }),
    route.release,
  )
  return { mesh, host, root, route, heard, rearmed, frame }
}

type Card = ReturnType<typeof mountCard>

function drawFrame(cards: readonly Card[], at: { x: number; y: number } | null, buttons = 0) {
  for (const card of cards) card.frame(at && { ...at, buttons })
}

function send(target: Element, type: string, at: { x: number; y: number }, buttons = 0, pointerType = 'mouse', pointerId = 5) {
  const event = new PointerEvent(type, {
    bubbles: true, cancelable: true, clientX: at.x, clientY: at.y, buttons, pointerType, pointerId, isPrimary: true, detail: type === 'click' ? 1 : 0,
  })
  Object.defineProperty(event, 'isTrusted', { value: true })
  target.dispatchEvent(event)
  return event
}

function meshAt({ x, y }: { x: number; y: number }) {
  const raycaster = new THREE.Raycaster()
  raycaster.setFromCamera(new THREE.Vector2(x / 400 - 1, 1 - y / 300), camera)
  return raycaster.intersectObjects(scene.children)[0]?.object
}

describe('overlapping Surfaces on the native route', () => {
  it.each(['front', 'rear'])('gives the pointer to the nearer Surface when the %s one mounts first', (first) => {
    const mountFront = () => mountCard({ z: 20, x: 60 })
    const mountRear = () => mountCard({ z: 0 })
    const early = first === 'front' ? mountFront() : mountRear()
    const late = first === 'front' ? mountRear() : mountFront()
    const [front, rear] = first === 'front' ? [early, late] : [late, early]
    drawFrame([early, late], CENTER)
    expect([front.route.riding(), rear.route.riding()]).toEqual([true, false])
    expect(meshAt(CENTER)).toBeUndefined()
    expect(rear.rearmed).toEqual([])
    send(front.root, 'pointermove', REAR_ONLY)
    expect(rear.route.riding()).toBe(true)
    send(rear.root, 'pointermove', CENTER)
    expect([front.route.riding(), rear.route.riding()]).toEqual([true, false])
  })

  it('relays a tap aimed at the covered host to the Surface in front, then lets it ride again', () => {
    const front = mountCard({ z: 20 })
    const rear = mountCard({ z: 0 })
    drawFrame([front, rear], null)
    expect(rear.route.riding()).toBe(true)
    const pressed: (THREE.Object3D | undefined)[] = []
    glCanvas.addEventListener('pointerdown', () => pressed.push(meshAt(CENTER)))
    send(rear.root, 'pointerdown', CENTER, 1, 'touch')
    expect(pressed).toEqual([front.mesh])
    drawFrame([front, rear], null)
    expect(front.route.riding()).toBe(false)
    send(rear.root, 'pointerup', CENTER, 0, 'touch')
    expect(send(rear.root, 'click', CENTER, 0, 'touch').defaultPrevented).toBe(true)
    expect(rear.heard).toEqual([])
    drawFrame([front, rear], null)
    expect([front.route.riding(), rear.route.riding()]).toEqual([true, true])
  })

  it('relays every Surface under a tap aimed at the last one in the page', () => {
    const cards = [mountCard({ z: 40 }), mountCard({ z: 20 }), mountCard({ z: 0 })]
    const [front, , rear] = cards
    if (!front || !rear) throw new Error('three cards were not mounted')
    drawFrame(cards, null)
    send(rear.root, 'pointerdown', CENTER, 1, 'touch')
    expect(cards.map((card) => card.route.riding())).toEqual([false, false, false])
    expect(meshAt(CENTER)).toBe(front.mesh)
    send(glCanvas, 'pointerup', CENTER, 0, 'touch')
    send(glCanvas, 'click', CENTER, 0, 'touch')
    drawFrame(cards, null)
    expect(cards.map((card) => card.route.riding())).toEqual([true, true, true])
  })

  it('relays both Surfaces under a tap aimed at the front one where a mesh covers them', () => {
    const front = mountCard({ z: 20 })
    const rear = mountCard({ z: 0 })
    const control = new THREE.Mesh(new THREE.PlaneGeometry(80, 80), new THREE.MeshBasicMaterial())
    control.position.z = 30
    scene.add(control)
    control.updateWorldMatrix(true, false)
    drawFrame([front, rear], null)
    send(front.root, 'pointerdown', CENTER, 1, 'touch')
    expect([front.route.riding(), rear.route.riding()]).toEqual([false, false])
    expect(meshAt(CENTER)).toBe(control)
  })

  it('lets the front Surface ride again on the tap after a drag that made no click', () => {
    const front = mountCard({ z: 20, x: 60 })
    const rear = mountCard({ z: 0 })
    drawFrame([front, rear], null)
    send(rear.root, 'pointerdown', CENTER, 1, 'touch')
    send(glCanvas, 'pointerup', REAR_ONLY, 0, 'touch')
    send(document.body, 'pointerdown', { x: 5, y: 5 }, 1, 'touch', 6)
    send(document.body, 'pointerup', { x: 5, y: 5 }, 0, 'touch', 6)
    send(document.body, 'click', { x: 5, y: 5 }, 0, 'touch', 6)
    drawFrame([front, rear], null)
    expect([front.route.riding(), rear.route.riding()]).toEqual([true, true])
  })

  it('leaves the rear Surface riding while a tap lands on the front one', () => {
    const rear = mountCard({ z: 0 })
    const front = mountCard({ z: 20 })
    drawFrame([rear, front], null)
    send(front.root, 'pointerdown', CENTER, 1, 'touch')
    expect(rear.route.riding()).toBe(true)
    send(front.root, 'pointerup', CENTER, 0, 'touch')
    send(front.root, 'click', CENTER, 0, 'touch')
    drawFrame([rear, front], null)
    expect(rear.route.riding()).toBe(true)
    expect(front.heard).toEqual(['pointerdown', 'pointerup', 'click'])
  })

  it('keeps the route of a press held in the rear Surface as it crosses the front one', () => {
    const front = mountCard({ z: 20, x: 60 })
    const rear = mountCard({ z: 0 })
    drawFrame([front, rear], REAR_ONLY)
    send(rear.root, 'pointerdown', REAR_ONLY, 1)
    send(rear.root, 'pointermove', CENTER, 1)
    drawFrame([front, rear], CENTER, 1)
    expect(rear.route.riding()).toBe(true)
    drawFrame([front, rear], CENTER)
    expect(rear.route.riding()).toBe(false)
  })

  it.each<[string, (rear: Card) => Card]>([
    ['takes no pointer events', () => mountCard({ z: 20, pointerEvents: 'none' })],
    ['opts out through its raycast', () => mountCard({ z: 20, raycast: () => {} })],
    ['has only empty content there', () => mountCard({ z: 20, pointerEvents: 'content' })],
    ['is hidden', () => {
      const front = mountCard({ z: 20 })
      front.mesh.visible = false
      return front
    }],
    ['is inert', () => {
      const front = mountCard({ z: 20 })
      front.root.setAttribute('inert', '')
      return front
    }],
    ['stands at the same depth', () => mountCard({ z: 0 })],
    ['stands inside its host on the page', (rear) => mountCard({ z: 20, hostParent: rear.root })],
    ['belongs to another scene', () => {
      const front = mountCard({ z: 20 })
      new THREE.Scene().add(front.mesh)
      return front
    }],
  ])('leaves the rear Surface riding when the other %s', (_, mountFront) => {
    const rear = mountCard({ z: 0 })
    const front = mountFront(rear)
    drawFrame([front, rear], CENTER)
    expect(rear.route.riding()).toBe(true)
  })

  it('relays to the front Surface while page content covers its host, until the pointer leaves', () => {
    mountPointerGate()
    const front = mountCard({ z: 20, x: 60 })
    const rear = mountCard({ z: 0 })
    let above: Element[] = []
    let below: Element[] = [rear.root, front.root]
    Object.assign(document, { elementsFromPoint: () => [...above, glCanvas, ...below] })
    drawFrame([front, rear], CENTER)
    drawFrame([front, rear], CENTER)
    expect(front.route.riding()).toBe(false)
    expect(meshAt(CENTER)).toBe(front.mesh)
    send(glCanvas, 'pointerdown', CENTER, 1)
    drawFrame([front, rear], CENTER, 1)
    send(glCanvas, 'pointerup', CENTER)
    send(glCanvas, 'click', CENTER)
    expect(front.route.riding()).toBe(false)
    send(glCanvas, 'pointermove', REAR_ONLY)
    expect([front.route.riding(), rear.route.riding()]).toEqual([true, true])
    above = [document.createElement('header')]
    send(document.body, 'pointermove', CENTER)
    expect(front.route.riding()).toBe(true)
    send(document.body, 'pointermove', REAR_ONLY)
    above = []
    below = [front.root, rear.root]
    send(front.root, 'pointermove', CENTER)
    expect(front.route.riding()).toBe(true)
  })
})

function mountPointerGate() {
  createCanvasRoot(glCanvas)
  const store = _roots.get(glCanvas)?.store
  if (!store) throw new Error('R3F store was not created')
  const renderer = { domElement: glCanvas }
  store.setState({
    // SAFETY: CanvasPointerGate reads only gl.domElement from the renderer state.
    gl: renderer as RootState['gl'],
    camera,
    scene,
  })
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  flushSync(() => root.render(createElement(context.Provider, { value: store }, createElement(CanvasPointerGate, { isTarget: () => false }))))
  cleanups.push(() => {
    flushSync(() => root.unmount())
    _roots.delete(glCanvas)
  })
}
