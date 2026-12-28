// @vitest-environment happy-dom
// Drag release uses recent hand movement, then the real Dial force field.
// The React/R3F frame subscription below runs without a renderer or module mocks.
import { createElement, type RefObject } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { flushSync } from 'react-dom'
import { _roots, context, createRoot as createCanvasRoot, type RootState, type ThreeEvent } from '@react-three/fiber'
import * as THREE from 'three'
import { composeFields, damping, detentField } from '@munari/core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { use1DOF } from './use1DOF'

const mounted: Array<{ root: Root; container: HTMLElement; canvas: HTMLCanvasElement }> = []
afterEach(() => { for (const item of mounted.splice(0)) { flushSync(() => item.root.unmount()); item.container.remove(); _roots.delete(item.canvas) } })

class CameraControls extends THREE.EventDispatcher { enabled = true }

function control(controls = new CameraControls()) {
  const canvas = document.createElement('canvas')
  createCanvasRoot(canvas)
  const frameStore = _roots.get(canvas)?.store
  if (!frameStore) throw new Error('R3F did not create its store')
  const renderer = { domElement: canvas }
  const invalidate = vi.fn()
  // SAFETY: the unconfigured root stays inactive; its invalidation guard
  // only needs a non-null renderer and never calls a renderer method.
  frameStore.setState({ controls, gl: renderer as RootState['gl'], invalidate })
  const result: RefObject<ReturnType<typeof use1DOF> | null> = { current: null }
  const field = composeFields(detentField(8, 50), damping(6))
  function Probe() {
    result.current = use1DOF({ field, localToQ: point => point.x })
    return null
  }
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  mounted.push({ root, container, canvas })
  flushSync(() => root.render(createElement(context.Provider, { value: frameStore }, createElement(Probe))))
  const instance = result.current
  if (!instance) throw new Error('The control did not mount')
  const object = new THREE.Object3D()
  const captured = new Set<number>()
  const target = Object.assign(new EventTarget(), {
    setPointerCapture(pointerId: number) { captured.add(pointerId) },
    releasePointerCapture(pointerId: number) { captured.delete(pointerId) },
  })
  const event = (q: number, timeStamp: number, pointerId = 1, button = 0, buttons = 1): ThreeEvent<PointerEvent> => {
    const input: Pick<ThreeEvent<PointerEvent>, 'eventObject' | 'ray' | 'stopPropagation' | 'target' | 'pointerId' | 'timeStamp' | 'button' | 'buttons'> = {
      eventObject: object,
      ray: new THREE.Ray(new THREE.Vector3(q, 0, 1), new THREE.Vector3(0, 0, -1)),
      stopPropagation() {}, target, pointerId, timeStamp, button, buttons,
    }
    // SAFETY: the handlers read only the ray, object, target and event fields above.
    return input as ThreeEvent<PointerEvent>
  }
  return {
    ...instance,
    controls,
    captured,
    down: (q: number, time: number, pointerId = 1, button = 0) => instance.bind.onPointerDown(event(q, time, pointerId, button)),
    move: (q: number, time: number, pointerId = 1) => instance.bind.onPointerMove(event(q, time, pointerId)),
    hover: (q: number, time: number) => instance.bind.onPointerMove(event(q, time, 1, -1, 0)),
    up: (q: number, time: number, pointerId = 1) => instance.bind.onPointerUp(event(q, time, pointerId)),
    unmount() { flushSync(() => root.unmount()) },
    frameRequests: () => invalidate.mock.calls.length,
    frames(count: number) {
      for (let index = 0; index < count; index++) {
        for (const subscription of frameStore.getState().internal.subscribers) subscription.ref.current(frameStore.getState(), 1 / 60)
      }
    },
  }
}

const cancelPointer = (pointerId: number) => window.dispatchEvent(new PointerEvent('pointercancel', { pointerId }))

function flick(hand: ReturnType<typeof control>) {
  hand.down(0, 0)
  hand.move(0.5, 10); hand.move(1, 20); hand.move(1.5, 30)
}

describe('release momentum', () => {
  it('settles in the released detent after a motionless one-second hold', () => {
    const hand = control()
    flick(hand)
    expect(hand.body.current.v).toBeGreaterThan(30)
    expect(hand.controls.enabled).toBe(false)
    hand.frames(60)
    hand.up(1.5, 1030)
    expect(Math.abs(hand.body.current.v)).toBeLessThan(1e-12)
    expect(hand.controls.enabled).toBe(true)
    hand.frames(600)
    expect(hand.body.current.q).toBeCloseTo(Math.PI / 2, 8)
  })

  it('keeps a quick flick and lets it cross detents after release', () => {
    const hand = control()
    flick(hand)
    const velocity = hand.body.current.v
    hand.up(1.5, 31)
    expect(hand.body.current.v).toBeGreaterThan(velocity * 0.9)
    hand.frames(600)
    expect(hand.body.current.q).toBeGreaterThan(Math.PI / 2 + Math.PI / 4)
  })

  it('drops stale velocity before a small movement resumes after a pause', () => {
    const hand = control()
    flick(hand)
    hand.move(1.501, 1030)
    hand.up(1.501, 1031)
    expect(Math.abs(hand.body.current.v)).toBeLessThan(0.001)
    hand.frames(600)
    expect(hand.body.current.q).toBeCloseTo(Math.PI / 2, 8)
  })

  it('drains momentum continuously as the release pause grows', () => {
    const velocities = [0, 5, 10, 20, 100, 1000].map(pause => {
      const hand = control()
      flick(hand)
      hand.up(1.5, 30 + pause)
      return hand.body.current.v
    })
    for (let index = 1; index < velocities.length; index++) {
      expect(velocities[index]).toBeLessThan(velocities[index - 1]!)
    }
    expect(velocities[0]).toBeGreaterThan(30)
    expect(velocities.at(-1)).toBeLessThan(1e-12)
  })
})

describe('pointer capture', () => {
  it('holds the pressing pointer until its release or cancel', () => {
    const dial = control()
    dial.down(0, 0, 1)
    expect([...dial.captured]).toEqual([1])
    dial.up(10, 16, 1)
    expect(dial.captured.size).toBe(0)
    dial.down(0, 32, 2)
    cancelPointer(2)
    expect(dial.captured.size).toBe(0)
    dial.down(0, 64, 3)
    expect([...dial.captured]).toEqual([3])
  })
})

describe('a drag whose release never comes', () => {
  const trusted = (event: Event) => Object.defineProperty(event, 'isTrusted', { value: true })
  const closeMenu = () => {
    window.dispatchEvent(trusted(new MouseEvent('contextmenu', { button: 0, buttons: 1, ctrlKey: true })))
    window.dispatchEvent(trusted(new PointerEvent('pointermove', { pointerType: 'mouse', button: -1, buttons: 0 })))
  }
  const hidePage = () => {
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    document.dispatchEvent(new Event('visibilitychange'))
    visibility.mockRestore()
  }
  it.each([
    { name: 'the browser cancels the pointer', lose: () => cancelPointer(1) },
    { name: 'the context menu takes the release', lose: closeMenu },
    { name: 'the window loses focus', lose: () => window.dispatchEvent(new Event('blur')) },
    { name: 'the page is hidden', lose: hidePage },
  ])('ends and settles in the nearest detent when $name', ({ lose }) => {
    const dial = control()
    const start = performance.now()
    dial.down(0, start)
    dial.move(0.25, start + 10)
    dial.move(0.5, start + 20)
    lose()
    expect(dial.captured.size).toBe(0)
    expect(dial.controls.enabled).toBe(true)
    dial.move(1.5, start + 30)
    expect(dial.body.current.q).toBe(0.5)
    dial.frames(600)
    expect(dial.body.current.q).toBeCloseTo(Math.PI / 4, 8)
  })

  it('ends at a move with no button held', () => {
    const dial = control()
    dial.down(0, 0)
    dial.move(0.5, 10)
    dial.hover(1.5, 20)
    expect(dial.body.current.q).toBe(0.5)
    expect(dial.captured.size).toBe(0)
    expect(dial.controls.enabled).toBe(true)
  })

  it.each([{ name: 'middle', button: 1 }, { name: 'right', button: 2 }])('does not start from the $name button', ({ button }) => {
    const dial = control()
    dial.down(0, 0, 1, button)
    dial.move(1, 10)
    expect(dial.body.current.q).toBe(0)
    expect(dial.controls.enabled).toBe(true)
  })
})

describe('frame requests on a demand canvas', () => {
  it('asks for a frame on each drag move and keeps asking after release until the body rests', () => {
    const hand = control()
    flick(hand)
    const duringDrag = hand.frameRequests()
    expect(duringDrag).toBeGreaterThanOrEqual(4)
    hand.up(1.5, 31)
    expect(hand.frameRequests()).toBe(duringDrag + 1)
    hand.frames(600)
    const atRest = hand.frameRequests()
    expect(atRest).toBeGreaterThan(duringDrag + 15)
    hand.frames(60)
    expect(hand.frameRequests()).toBe(atRest)
  })

  it('asks for frames after an impulse on a resting body', () => {
    const hand = control()
    hand.frames(30)
    const resting = hand.frameRequests()
    hand.impulse(5)
    expect(hand.frameRequests()).toBe(resting + 1)
    hand.frames(1)
    expect(hand.frameRequests()).toBe(resting + 2)
  })
})

describe('camera controls during overlapping gestures', () => {
  it('keeps controls suspended until both controls release their own pointers', () => {
    const controls = new CameraControls()
    const first = control(controls)
    const second = control(controls)
    first.down(0, 0, 23)
    second.down(0, 0, 24)

    first.up(0, 10, 23)
    expect(controls.enabled).toBe(false)

    second.up(0, 10, 24)
    expect(controls.enabled).toBe(true)
  })

  it('releases each unmounted control without ending another control gesture', () => {
    const controls = new CameraControls()
    const first = control(controls)
    const second = control(controls)
    first.down(0, 0, 23)
    second.down(0, 0, 24)

    first.unmount()
    expect(controls.enabled).toBe(false)

    second.unmount()
    expect(controls.enabled).toBe(true)
  })

  it('restores controls that were disabled before the gesture', () => {
    const controls = new CameraControls()
    controls.enabled = false
    const hand = control(controls)
    hand.down(0, 0)
    hand.up(0, 10)

    expect(controls.enabled).toBe(false)
  })

  it('ignores another pointer and releases its own cancelled gesture', () => {
    const hand = control()
    hand.down(0, 0, 23)
    hand.move(1, 10, 24)
    hand.up(1, 20, 24)
    cancelPointer(24)

    expect(hand.body.current.q).toBe(0)
    expect(hand.controls.enabled).toBe(false)

    cancelPointer(23)

    expect(hand.controls.enabled).toBe(true)
  })
})
