// @vitest-environment happy-dom
import type { ThreeEvent } from '@react-three/fiber'
import { describe, expect, it } from 'vitest'
import { captureR3fPointer } from './r3fPointerCapture'

function press({ button = 0, ctrlKey = false }) {
  const captured = new Set<number>()
  const target = Object.assign(new EventTarget(), {
    setPointerCapture(pointerId: number) { captured.add(pointerId) },
    releasePointerCapture(pointerId: number) { captured.delete(pointerId) },
  })
  const nativeEvent = new PointerEvent('pointerdown', { view: window })
  const event: Pick<ThreeEvent<PointerEvent>, 'target' | 'pointerId' | 'button' | 'ctrlKey' | 'nativeEvent'> = { target, pointerId: 1, button, ctrlKey, nativeEvent }
  // SAFETY: captureR3fPointer reads only the five fields above.
  const release = captureR3fPointer(event as ThreeEvent<PointerEvent>)
  return { release, isCaptured: () => captured.has(1) }
}

const send = (type: string, init: PointerEventInit, to: EventTarget = window) => to.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 1, ...init }))
const move = (buttons: number, pointerId = 1) => send('pointermove', { button: -1, buttons, pointerId })

describe('capturing a press', () => {
  it.each([{ name: 'the main button', button: 0 }, { name: 'the middle button', button: 1 }])('captures $name at once', ({ button }) => {
    const hand = press({ button })
    expect(hand.isCaptured()).toBe(true)
    hand.release()
    expect(hand.isCaptured()).toBe(false)
  })

  it.each([
    { name: 'a right press', button: 2, ctrlKey: false, buttons: 2 },
    { name: 'a Ctrl+click', button: 0, ctrlKey: true, buttons: 1 },
  ])('captures $name only once it is dragged', ({ button, ctrlKey, buttons }) => {
    const hand = press({ button, ctrlKey })
    move(0)
    move(1, 2)
    expect(hand.isCaptured()).toBe(false)
    move(buttons)
    expect(hand.isCaptured()).toBe(true)
    hand.release()
    expect(hand.isCaptured()).toBe(false)
  })

  it.each([
    { name: 'first drag move', type: 'pointermove', init: { button: -1, buttons: 2 } },
    { name: 'release', type: 'pointerup', init: { button: 2, buttons: 0 } },
  ])('has captured a right press before the page hears its $name', ({ type, init }) => {
    const hand = press({ button: 2 })
    const heard: boolean[] = []
    document.body.addEventListener(type, () => { heard.push(hand.isCaptured()) }, { once: true })
    send(type, init, document.body)
    expect(heard).toEqual([true])
    hand.release()
    expect(hand.isCaptured()).toBe(false)
  })

  it('does not take the move that stands for a pointerdown as a drag', () => {
    const hand = press({ button: 2 })
    send('pointermove', { button: 2, buttons: 2 })
    expect(hand.isCaptured()).toBe(false)
    hand.release()
  })

  it('never captures a press that ended before a drag', () => {
    const hand = press({ button: 2 })
    hand.release()
    move(1)
    expect(hand.isCaptured()).toBe(false)
  })
})
