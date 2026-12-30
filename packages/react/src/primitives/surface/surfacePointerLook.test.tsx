// @vitest-environment happy-dom
import { act } from 'react'
import { _roots, createRoot, events, extend, unmountComponentAtNode } from '@react-three/fiber'
import { HOVER_ATTR, trackPointerPlace } from '@munari/core'
import * as THREE from 'three'
import { WebGPURenderer } from 'three/webgpu'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { CanvasPointerGate } from '../CanvasPointerGate'
import { canvasTakesPointer } from '../hitAreaTestReading'
import { createPointerLook, type PointerLook } from './surfacePointerLook'
import { createRelayHover } from './surfaceRelayHover'

extend({ Mesh: THREE.Mesh, PlaneGeometry: THREE.PlaneGeometry, MeshBasicMaterial: THREE.MeshBasicMaterial })
Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true)

const AWAY = 100
const topmostElement = document.elementFromPoint
let front: Element | null
let stopPlace: () => void
let ends: (() => Promise<void> | void)[]

beforeEach(() => {
  document.body.innerHTML = ''
  front = null
  ends = []
  document.elementFromPoint = () => front
  stopPlace = trackPointerPlace()
  pointer('mouse', 0)
})
afterEach(async () => {
  for (const end of ends) await end()
  stopPlace()
  document.elementFromPoint = topmostElement
})

class IdleRenderer extends WebGPURenderer {
  override render() {}
  override setSize() {
    return this
  }
  override setPixelRatio() {}
}

function pointer(pointerType: string, buttons: number, type = 'pointermove') {
  const event = new PointerEvent(type, { bubbles: true, clientX: 50, clientY: 50, pointerType, pointerId: 1, buttons })
  Object.defineProperty(event, 'isTrusted', { value: true })
  document.body.dispatchEvent(event)
}

async function mountCard(onOver: () => void = () => {}, isGated = false) {
  const canvas = document.createElement('canvas')
  canvas.getBoundingClientRect = () => new DOMRect(0, 0, 100, 100)
  Object.defineProperties(canvas, { offsetWidth: { value: 100 }, offsetHeight: { value: 100 } })
  const content = document.createElement('div')
  content.getBoundingClientRect = () => new DOMRect(0, 0, 100, 100)
  document.body.append(canvas, content)
  front = canvas
  const heard: string[] = []
  let mesh: THREE.Mesh | null = null
  const root = createRoot(canvas)
  const state = () => {
    const store = _roots.get(canvas)?.store
    if (!store) throw new Error('R3F made no store')
    return store.getState()
  }
  const hover = createRelayHover(() => mesh, state)
  await act(async () => {
    await root.configure({ gl: new IdleRenderer({ canvas }), events, frameloop: 'never', orthographic: true, camera: { position: [0, 0, 10], zoom: 10 }, size: { width: 100, height: 100, top: 0, left: 0 } })
  })
  await act(async () => root.render(<>
    {isGated && <CanvasPointerGate isTarget={(object) => object === mesh} />}
    <mesh
      ref={(next: THREE.Mesh | null) => { mesh = next }}
      position-x={AWAY}
      onPointerOver={() => { heard.push('over'); onOver() }}
      onPointerOut={() => heard.push('out')}
      onPointerMove={(event) => { heard.push('move'); hover.forward(content, event.uv?.x ?? 0, event.uv?.y ?? 0, 'move') }}
    >
      <planeGeometry args={[4, 4]} />
      <meshBasicMaterial />
    </mesh>
  </>))
  const look: PointerLook = createPointerLook(() => (mesh ? [mesh] : []), state)
  ends.push(look.dispose, () => act(async () => unmountComponentAtNode(canvas)))
  const settled = () => new Promise((resolve) => setTimeout(resolve))
  const draw = async () => {
    state().scene.updateMatrixWorld()
    state().camera.updateMatrixWorld()
    look.request()
    await settled()
  }
  const moveTo = async (x: number) => {
    if (!mesh) throw new Error('the card is not mounted')
    mesh.position.x = x
    await draw()
  }
  return { canvas, state, draw, moveTo, settled, heard, isHovered: () => content.hasAttribute(HOVER_ATTR) }
}

describe('a three.js card and a mouse that does not move', () => {
  it('hovers the card that arrives, and tells the app once', async () => {
    const card = await mountCard()
    await card.draw()
    expect(card.heard).toEqual([])
    await card.moveTo(0)
    await card.draw()
    expect({ hovered: card.isHovered(), heard: card.heard }).toEqual({ hovered: true, heard: ['over', 'move'] })
  })

  it('tells the card the new point under the mouse as it moves on', async () => {
    const card = await mountCard()
    await card.moveTo(0)
    await card.moveTo(1)
    expect({ hovered: card.isHovered(), heard: card.heard }).toEqual({ hovered: true, heard: ['over', 'move', 'move'] })
  })

  it.each<[string, (card: Awaited<ReturnType<typeof mountCard>>) => Promise<void>]>([
    ['the card moves away', (card) => card.moveTo(AWAY)],
    ['the camera turns away', (card) => { card.state().camera.position.x = AWAY; return card.draw() }],
  ])('ends the hover once when %s', async (_, leave) => {
    const card = await mountCard()
    await card.moveTo(0)
    card.canvas.style.cursor = 'pointer'
    await leave(card)
    await card.draw()
    expect({ hovered: card.isHovered(), cursor: card.canvas.style.cursor, heard: card.heard }).toEqual({ hovered: false, cursor: '', heard: ['over', 'move', 'out'] })
  })

  it.each<[string, () => void]>([
    ['is released', () => pointer('mouse', 0, 'pointerup')],
    ['is released in a page that stops the event', () => {
      document.body.addEventListener('pointerup', (event) => event.stopPropagation(), { once: true })
      pointer('mouse', 0, 'pointerup')
    }],
    ['is cancelled', () => pointer('mouse', 1, 'pointercancel')],
    ['is lost with the focus', () => window.dispatchEvent(new Event('blur'))],
  ])('keeps the hover while a button is held, and ends it with no draw when the press %s', async (_, end) => {
    const card = await mountCard()
    await card.moveTo(0)
    pointer('mouse', 1, 'pointerdown')
    await card.moveTo(AWAY)
    expect(card.isHovered()).toBe(true)
    end()
    await card.settled()
    expect(card.isHovered()).toBe(false)
  })

  it.each<[string, (card: Awaited<ReturnType<typeof mountCard>>) => void]>([
    ['a button is held on the page', () => pointer('mouse', 1, 'pointerdown')],
    ['the app has turned the events of the canvas off', (card) => { act(() => card.state().setEvents({ enabled: false })) }],
  ])('gives the page the mouse when the card leaves while %s', async (_, start) => {
    const card = await mountCard(() => {}, true)
    await card.moveTo(0)
    expect(canvasTakesPointer(card.canvas)).toBe(true)
    front = document.body
    start(card)
    await card.moveTo(AWAY)
    expect(canvasTakesPointer(card.canvas)).toBe(false)
  })

  it('hovers no card where a finger was', async () => {
    const card = await mountCard()
    pointer('touch', 0)
    await card.moveTo(0)
    expect(card.heard).toEqual([])
  })

  it('hovers no card under page content', async () => {
    const card = await mountCard()
    front = document.body
    await card.moveTo(0)
    expect(card.heard).toEqual([])
  })

  it('gives the hover to the front canvas, and back when its card leaves', async () => {
    const rear = await mountCard()
    await rear.moveTo(0)
    const over = await mountCard()
    await over.moveTo(0)
    await rear.draw()
    expect([rear.isHovered(), over.isHovered()]).toEqual([false, true])
    front = rear.canvas
    await over.moveTo(AWAY)
    expect([rear.isHovered(), over.isHovered()]).toEqual([true, false])
  })

  it('ends the hover of the card before it when a handler of the app throws', async () => {
    const errors: string[] = []
    const onError = (error: Error) => { errors.push(String(error)) }
    process.on('uncaughtException', onError)
    ends.push(() => { process.off('uncaughtException', onError) })
    const rear = await mountCard()
    await rear.moveTo(0)
    const over = await mountCard(() => { throw new Error('the app failed') })
    await over.moveTo(0)
    expect(rear.isHovered()).toBe(false)
    expect(errors).toEqual(['Error: the app failed'])
  })
})
