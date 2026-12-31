// @vitest-environment happy-dom
import { act, type ReactNode } from 'react'
import { _roots, createPortal, createRoot, events, extend, unmountComponentAtNode, type ThreeEvent } from '@react-three/fiber'
import * as THREE from 'three'
import { WebGPURenderer } from 'three/webgpu'
import { afterEach, describe, expect, it } from 'vitest'
import { CanvasPointerGate } from '../CanvasPointerGate'
import { hearsPointer } from './surfaceControls'
import { followControlPresses } from './surfaceControlPress'
import { controlAt } from './surfaceHitRegion'
import { filterSceneHits } from './sceneHits'
import { markSurfaceMesh, sceneCovers } from './surfaceOcclusion'
import { registerOverlap } from './surfaceOverlap'

extend({ Mesh: THREE.Mesh, Group: THREE.Group, LOD: THREE.LOD, Sprite: THREE.Sprite, SpriteMaterial: THREE.SpriteMaterial, PlaneGeometry: THREE.PlaneGeometry, MeshBasicMaterial: THREE.MeshBasicMaterial })
Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true)

const canvases: HTMLCanvasElement[] = []
const hear = () => {}
const SURFACE_DISTANCE = 10

afterEach(async () => {
  for (const canvas of canvases.splice(0)) await act(async () => unmountComponentAtNode(canvas))
})

class IdleRenderer extends WebGPURenderer {
  override render() {}
  override setSize() {
    return this
  }
  override setPixelRatio() {}
}

async function mountScene(scene: ReactNode) {
  const canvas = document.createElement('canvas')
  canvas.getBoundingClientRect = () => new DOMRect(0, 0, 100, 100)
  document.body.append(canvas)
  canvases.push(canvas)
  const root = createRoot(canvas)
  await act(async () => {
    await root.configure({ gl: new IdleRenderer({ canvas }), frameloop: 'never', orthographic: true, camera: { position: [0, 0, 10], zoom: 10 }, size: { width: 100, height: 100, top: 0, left: 0 } })
  })
  const render = (next: ReactNode) => act(async () => root.render(next))
  await render(scene)
  const store = _roots.get(canvas)?.store
  if (!store) throw new Error('R3F made no store')
  const state = () => {
    const current = store.getState()
    current.scene.updateMatrixWorld()
    return current
  }
  const objectAt = (name: string) => {
    const object = state().scene.getObjectByName(name)
    if (!object) throw new Error(`the scene has no ${name}`)
    return object
  }
  return { canvas, render, state, objectAt, store }
}

const quad = (
  <>
    <planeGeometry args={[1, 1]} />
    <meshBasicMaterial />
  </>
)

const surface = (children: ReactNode) => (
  <mesh name="surface" ref={(mesh: THREE.Mesh) => markSurfaceMesh(mesh, () => ({ raycaster: new THREE.Raycaster() }))} onPointerDown={hear}>
    <planeGeometry args={[4, 4]} />
    <meshBasicMaterial />
    {children}
  </mesh>
)

async function rayInto(children: ReactNode, beside: ReactNode = null) {
  const { state, objectAt } = await mountScene(<>{surface(children)}{beside}</>)
  const ray = new THREE.Raycaster(new THREE.Vector3(0, 0, SURFACE_DISTANCE), new THREE.Vector3(0, 0, -1))
  ray.camera = new THREE.PerspectiveCamera()
  const canvas = state()
  return { coversContent: sceneCovers(objectAt('surface'), ray, SURFACE_DISTANCE), takesRay: controlAt(canvas, ray)?.surface === objectAt('surface') }
}

describe('hearsPointer', () => {
  it.each(['onPointerDown', 'onPointerUp', 'onPointerOver', 'onClick', 'onContextMenu'])('hears through %s, and R3F lists the object', async (handler) => {
    const { state, objectAt } = await mountScene(<mesh name="button" {...{ [handler]: hear }}>{quad}</mesh>)
    expect(hearsPointer(objectAt('button'))).toBe(true)
    expect(state().internal.interaction).toContain(objectAt('button'))
  })

  it('hears nothing through onWheel, onPointerMissed or no handler', async () => {
    const { objectAt } = await mountScene(<><mesh name="wheel" onWheel={hear} onPointerMissed={hear}>{quad}</mesh><mesh name="plain">{quad}</mesh></>)
    expect([hearsPointer(objectAt('wheel')), hearsPointer(objectAt('plain')), hearsPointer(new THREE.Mesh())]).toEqual([false, false, false])
  })

  it('stops hearing when the handler goes', async () => {
    const { render, objectAt } = await mountScene(<mesh name="button" onClick={hear}>{quad}</mesh>)
    await render(<mesh name="button">{quad}</mesh>)
    expect(hearsPointer(objectAt('button'))).toBe(false)
  })
})

describe('a child of a Surface', () => {
  it.each<[string, () => ReactNode, boolean]>([
    ['a mesh with a handler takes the pointer', () => <mesh position-z={1} onPointerDown={hear}>{quad}</mesh>, true],
    ['a mesh in a group with a handler takes the pointer', () => <group onClick={hear}><mesh position-z={1}>{quad}</mesh></group>, true],
    ['a mesh without a handler lets the pointer through', () => <mesh position-z={1}>{quad}</mesh>, false],
    ['a control in the plane of its card takes the pointer', () => <mesh onPointerDown={hear}>{quad}</mesh>, true],
    ['a control within the tie behind its card takes the pointer', () => <mesh position-z={-0.0005} onPointerDown={hear}>{quad}</mesh>, true],
    ['a sprite with a handler takes the pointer', () => <sprite position-z={1} onPointerDown={hear}><spriteMaterial /></sprite>, true],
    ['a sprite without a handler lets the pointer through', () => <sprite position-z={1}><spriteMaterial /></sprite>, false],
    ['a hidden control lets the pointer through', () => <mesh position-z={1} visible={false} onPointerDown={hear}>{quad}</mesh>, false],
    ['a control in a hidden group lets the pointer through', () => <group visible={false}><mesh position-z={1} onPointerDown={hear}>{quad}</mesh></group>, false],
  ])('%s', async (_, child, takes) => {
    expect(await rayInto(child())).toEqual({ coversContent: takes, takesRay: takes })
  })

  it('does not cover the content from behind it', async () => {
    expect((await rayInto(<mesh position-z={-1} onPointerDown={hear}>{quad}</mesh>)).coversContent).toBe(false)
  })

  it('raycasts once when it is a level of an LOD with a handler', async () => {
    const { state, objectAt } = await mountScene(<lOD onClick={hear}>{surface(null)}</lOD>)
    const card = objectAt('surface')
    const { parent } = card
    if (!(parent instanceof THREE.LOD)) throw new Error('the surface is in no LOD')
    parent.addLevel(card)
    card.raycast = (ray) => { sceneCovers(card, ray, SURFACE_DISTANCE) }
    const ray = new THREE.Raycaster(new THREE.Vector3(0, 0, SURFACE_DISTANCE), new THREE.Vector3(0, 0, -1))
    state()
    expect(() => ray.intersectObject(card)).not.toThrow()
  })

  it('is not covered by a level of an LOD that is not drawn', async () => {
    const { state, objectAt } = await mountScene(<>{surface(null)}<lOD name="lod" position-z={1} onClick={hear}><mesh name="level">{quad}</mesh></lOD></>)
    const lod = objectAt('lod')
    if (!(lod instanceof THREE.LOD)) throw new Error('the scene has no LOD')
    lod.addLevel(objectAt('level'))
    const ray = new THREE.Raycaster(new THREE.Vector3(0, 0, SURFACE_DISTANCE), new THREE.Vector3(0, 0, -1))
    state()
    expect(sceneCovers(objectAt('surface'), ray, SURFACE_DISTANCE)).toBe(true)
    objectAt('level').visible = false
    expect(sceneCovers(objectAt('surface'), ray, SURFACE_DISTANCE)).toBe(false)
  })

  it('covers the content from the scene with a sprite that has a handler', async () => {
    expect(await rayInto(null, <group onClick={hear}><sprite position-z={1}><spriteMaterial /></sprite></group>)).toEqual({ coversContent: true, takesRay: false })
  })

  it('gives the pointer to a scene mesh in front of it', async () => {
    const control = <mesh position-z={1} onPointerDown={hear}>{quad}</mesh>
    const { takesRay } = await rayInto(control, <mesh position-z={2}>{quad}</mesh>)
    expect(takesRay).toBe(false)
  })

  it('gives the pointer to a Surface in front of it', async () => {
    const control = <mesh position-z={1} onPointerDown={hear}>{quad}</mesh>
    const { state, objectAt } = await mountScene(<>{surface(control)}<mesh name="front" position-z={2}>{quad}</mesh></>)
    const front = objectAt('front')
    const unmark = markSurfaceMesh(front, state)
    const forget = registerOverlap(front, { takesRay: THREE.Mesh.prototype.raycast, host: () => null, root: () => null, riding: () => false, relayPress: hear })
    const forgetCard = registerOverlap(objectAt('surface'), { takesRay: () => {}, host: () => null, root: () => null, riding: () => false, relayPress: hear })
    const ray = new THREE.Raycaster(new THREE.Vector3(0, 0, SURFACE_DISTANCE), new THREE.Vector3(0, 0, -1))
    try {
      expect(controlAt(state(), ray)).toBeNull()
      forget()
      expect(controlAt(state(), ray)?.surface).toBe(objectAt('surface'))
    } finally {
      for (const end of [forget, forgetCard, unmark]) end()
    }
  })

  it('takes no ray in a portal, which has a camera of its own', async () => {
    const control = <mesh position-z={1} onPointerDown={hear}>{quad}</mesh>
    const { state } = await mountScene(createPortal(surface(control), new THREE.Scene()))
    const ray = new THREE.Raycaster(new THREE.Vector3(0, 0, SURFACE_DISTANCE), new THREE.Vector3(0, 0, -1))
    expect(controlAt(state(), ray)).toBeNull()
  })

  it('takes no ray as an object of the scene', async () => {
    const { takesRay } = await rayInto(null, <mesh position-z={1} onPointerDown={hear}>{quad}</mesh>)
    expect(takesRay).toBe(false)
  })
})

describe('a press on a control that ends with no release', () => {
  it.each([
    { stops: false, heard: ['button', 'group'] },
    { stops: true, heard: ['button'] },
  ])('sends one cancel up to the Surface, or to the object that stops it: $heard', async ({ stops, heard }) => {
    const cancelled: string[] = []
    const cancel = (event: ThreeEvent<PointerEvent>) => {
      cancelled.push(`${event.eventObject.name} ${event.pointerId}`)
      if (stops) event.stopPropagation()
    }
    const control = <group name="group" onPointerCancel={cancel}><mesh name="button" position-z={1} onPointerCancel={cancel}>{quad}</mesh></group>
    const { canvas, state, objectAt } = await mountScene(<group onPointerCancel={cancel}>{surface(control)}</group>)
    const card = objectAt('surface')
    if (!(card instanceof THREE.Mesh)) throw new Error('the surface is no mesh')
    const held = new Set<number>()
    const hold = { press: (id: number) => { held.add(id) }, release: (id: number) => { held.delete(id) }, drew: hear, dispose: hear }
    const stop = followControlPresses(canvas, { current: card }, state, hold)
    canvas.dispatchEvent(new PointerEvent('pointerdown', { clientX: 50, clientY: 50, pointerId: 7, pointerType: 'touch' }))
    expect([...held]).toEqual([7])
    window.dispatchEvent(new Event('blur'))
    window.dispatchEvent(new Event('blur'))
    expect({ cancelled, held: [...held] }).toEqual({ cancelled: heard.map((name) => `${name} 7`), held: [] })
    stop()
  })
})

describe('the rest of a press the canvas heard', () => {
  async function mountPressed(control: ReactNode, around: (card: ReactNode) => ReactNode = (card) => card) {
    const heard: string[] = []
    const note = (event: ThreeEvent<PointerEvent>) => { heard.push(`${event.eventObject.name} ${event.nativeEvent.type}`) }
    const stopDown = (event: ThreeEvent<PointerEvent>) => event.stopPropagation()
    const behind = <mesh key="behind" name="behind" position-z={-2} scale={8} onPointerUp={note} onClick={note}>{quad}</mesh>
    const card = (
      <mesh key="card" name="surface" ref={(mesh: THREE.Mesh) => markSurfaceMesh(mesh, () => ({ raycaster: new THREE.Raycaster() }))} onPointerDown={stopDown}>
        <planeGeometry args={[4, 4]} />
        <meshBasicMaterial />
        {control}
      </mesh>
    )
    const mounted = await mountScene([around(card), behind])
    const { canvas, store, state, render } = mounted
    store.setState({ events: { ...store.getState().events, ...events(store) } })
    store.getState().events.connect?.(canvas)
    const stopFiltering = filterSceneHits(store)
    const send = (type: string, target: Element = canvas, x = 50) => {
      state()
      const event = new PointerEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: 50, pointerId: 1, isPrimary: true })
      Object.defineProperties(event, { isTrusted: { value: true }, offsetX: { value: x }, offsetY: { value: 50 } })
      target.dispatchEvent(event)
    }
    const closeCard = () => render([behind])
    const stop = () => { stopFiltering(); store.getState().events.disconnect?.() }
    return { ...mounted, heard, send, closeCard, stop }
  }

  it.each(['pointerdown', 'pointerup'])('clicks nothing behind a card that closed at %s', async (closesAt) => {
    const { heard, send, closeCard, stop } = await mountPressed(null)
    for (const type of ['pointerdown', 'pointerup', 'click']) {
      send(type)
      if (type === closesAt) await closeCard()
    }
    expect(heard).not.toContain('behind click')
    heard.length = 0
    for (const type of ['pointerdown', 'pointerup', 'click']) send(type)
    expect(heard).toEqual(['behind pointerup', 'behind click'])
    stop()
  })

  it('clicks a control when the pointer slides from its front part to its back part', async () => {
    const clicks: string[] = []
    const { send, canvas, stop } = await mountPressed(
      <group onClick={() => { clicks.push('click') }}>
        <mesh position-z={2} scale={0.4}>{quad}</mesh>
        <mesh position-z={1} scale={2} onPointerOver={hear}>{quad}</mesh>
      </group>,
    )
    send('pointerdown')
    for (const type of ['pointerup', 'click']) send(type, canvas, 55)
    expect(clicks).toEqual(['click'])
    stop()
  })

  it('tells the group around a card of no miss when the card is pressed', async () => {
    const missed: string[] = []
    const { send, stop } = await mountPressed(null, (card) => (
      <group key="group" onPointerMissed={(event) => { missed.push(event.type) }} onClick={hear}>{card}</group>
    ))
    for (const type of ['pointerdown', 'pointerup', 'click']) send(type)
    expect(missed).toEqual([])
    stop()
  })

  it('clicks nothing for a press on the page after a click in the scene', async () => {
    const { heard, send, closeCard, stop } = await mountPressed(null)
    await closeCard()
    for (const type of ['pointerdown', 'pointerup', 'click']) send(type)
    expect(heard).toEqual(['behind pointerup', 'behind click'])
    send('pointerdown', document.body)
    send('click')
    expect(heard).toEqual(['behind pointerup', 'behind click'])
    stop()
  })

  it('sends a control nothing after its cancel, and the next press whole', async () => {
    const heard: string[] = []
    const note = (event: ThreeEvent<PointerEvent>) => { heard.push(event.nativeEvent.type) }
    const control = <mesh name="button" position-z={1} onPointerDown={note} onPointerCancel={note} onPointerUp={note} onClick={note}>{quad}</mesh>
    const { canvas, state, objectAt, heard: behind, send, stop } = await mountPressed(control)
    const card = objectAt('surface')
    if (!(card instanceof THREE.Mesh)) throw new Error('the surface is no mesh')
    const stopFollowing = followControlPresses(canvas, { current: card }, state, { press: hear, release: hear, drew: hear, dispose: hear })
    send('pointerdown')
    window.dispatchEvent(new Event('blur'))
    send('pointerup')
    send('click')
    expect({ heard, behind }).toEqual({ heard: ['pointerdown', 'pointercancel'], behind: [] })
    heard.length = 0
    for (const type of ['pointerdown', 'pointerup', 'click']) send(type)
    expect(heard).toEqual(['pointerdown', 'pointerup', 'click'])
    heard.length = 0
    send('pointerdown')
    window.dispatchEvent(new Event('blur'))
    send('pointerdown', document.body)
    send('pointerup')
    expect(heard).toEqual(['pointerdown', 'pointercancel', 'pointerup'])
    stopFollowing()
    stop()
  })
})

describe('the click after a press under CanvasPointerGate', () => {
  it('reaches a control before a document listener younger than the gate, also after the camera changes', async () => {
    const control = <mesh position={[3, 0, 1]} onClick={hear}>{quad}</mesh>
    const { canvas, state } = await mountScene(<>{surface(control)}<CanvasPointerGate isTarget={({ name }) => name === 'surface'} /></>)
    const topmost = document.elementFromPoint
    document.elementFromPoint = () => canvas
    const listening = new AbortController()
    document.addEventListener('click', (event) => {
      if (event.target !== canvas) event.stopImmediatePropagation()
    }, { capture: true, signal: listening.signal })
    let clicks = 0
    canvas.addEventListener('click', () => clicks++)
    try {
      await act(async () => state().set({ camera: state().camera.clone() }))
      for (const type of ['pointerdown', 'pointerup', 'click']) {
        document.body.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, clientX: 80, clientY: 50, pointerId: 1, detail: type === 'click' ? 1 : 0 }))
      }
      expect(clicks).toBe(1)
    } finally {
      listening.abort()
      document.elementFromPoint = topmost
    }
  })

  it.each([
    { place: 'a control past the edge of its Surface', clientX: 80, heard: ['canvas'] },
    { place: 'the content', clientX: 50, heard: [] },
  ])('reaches no page element, and the canvas only from a control: $place', async ({ clientX, heard }) => {
    const control = <mesh position={[3, 0, 1]} onClick={hear}>{quad}</mesh>
    const { canvas, state } = await mountScene(<>{surface(control)}<CanvasPointerGate isTarget={({ name }) => name === 'surface'} /></>)
    state()
    const page = document.createElement('button')
    document.body.append(page)
    const topmost = document.elementFromPoint
    document.elementFromPoint = () => canvas
    const clicked: string[] = []
    page.addEventListener('click', () => clicked.push('page'))
    canvas.addEventListener('click', () => clicked.push('canvas'))
    try {
      for (const type of ['pointerdown', 'pointerup', 'click']) {
        page.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, clientX, clientY: 50, pointerId: 1, detail: type === 'click' ? 1 : 0 }))
      }
      expect(clicked).toEqual(heard)
    } finally {
      document.elementFromPoint = topmost
      page.remove()
    }
  })
})
