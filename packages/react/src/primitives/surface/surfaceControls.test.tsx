// @vitest-environment happy-dom
import { act, type ReactNode } from 'react'
import { _roots, createPortal, createRoot, extend, unmountComponentAtNode } from '@react-three/fiber'
import * as THREE from 'three'
import { WebGPURenderer } from 'three/webgpu'
import { afterEach, describe, expect, it } from 'vitest'
import { CanvasPointerGate } from '../CanvasPointerGate'
import { hearsPointer } from './surfaceControls'
import { surfaceOfControlAt } from './surfaceHitRegion'
import { markSurfaceMesh, sceneMeshCovers } from './surfaceOcclusion'

extend({ Mesh: THREE.Mesh, Group: THREE.Group, PlaneGeometry: THREE.PlaneGeometry, MeshBasicMaterial: THREE.MeshBasicMaterial })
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
  return { canvas, render, state, objectAt }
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
  return { coversContent: sceneMeshCovers(objectAt('surface'), ray, SURFACE_DISTANCE), takesRay: surfaceOfControlAt(canvas, ray) === objectAt('surface') }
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
    ['a hidden control lets the pointer through', () => <mesh position-z={1} visible={false} onPointerDown={hear}>{quad}</mesh>, false],
    ['a control in a hidden group lets the pointer through', () => <group visible={false}><mesh position-z={1} onPointerDown={hear}>{quad}</mesh></group>, false],
  ])('%s', async (_, child, takes) => {
    expect(await rayInto(child())).toEqual({ coversContent: takes, takesRay: takes })
  })

  it('does not cover the content from behind it', async () => {
    expect((await rayInto(<mesh position-z={-1} onPointerDown={hear}>{quad}</mesh>)).coversContent).toBe(false)
  })

  it('gives the pointer to a scene mesh in front of it', async () => {
    const control = <mesh position-z={1} onPointerDown={hear}>{quad}</mesh>
    const { takesRay } = await rayInto(control, <mesh position-z={2}>{quad}</mesh>)
    expect(takesRay).toBe(false)
  })

  it('takes no ray in a portal, which has a camera of its own', async () => {
    const control = <mesh position-z={1} onPointerDown={hear}>{quad}</mesh>
    const { state } = await mountScene(createPortal(surface(control), new THREE.Scene()))
    const ray = new THREE.Raycaster(new THREE.Vector3(0, 0, SURFACE_DISTANCE), new THREE.Vector3(0, 0, -1))
    expect(surfaceOfControlAt(state(), ray)).toBeNull()
  })

  it('takes no ray as an object of the scene', async () => {
    const { takesRay } = await rayInto(null, <mesh position-z={1} onPointerDown={hear}>{quad}</mesh>)
    expect(takesRay).toBe(false)
  })
})

describe('the click after a press under CanvasPointerGate', () => {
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
