// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { createPressClicks } from '@munari/core'

const at = (clientX: number, pointerId: number, pointerType = 'touch') => ({ clientX, clientY: 100, pointerId, pointerType, detail: 1 })
const press = (clientX: number, pointerId = 1) => new PointerEvent('pointerdown', at(clientX, pointerId))
const release = (clientX: number, pointerId = 1) => new PointerEvent('pointerup', at(clientX, pointerId))
const click = (clientX: number, pointerId = 1) => new PointerEvent('click', at(clientX, pointerId))
const clickWithoutPointer = (clientX: number, detail = 1) => new MouseEvent('click', { clientX, clientY: 100, detail })

describe('the click of a press', () => {
  it('goes to the scene once, wherever the press ended', () => {
    const clicks = createPressClicks()
    clicks.press(press(100), true)
    clicks.end(release(400))
    expect(clicks.scenePressOf(click(400))).not.toBeNull()
    expect(clicks.scenePressOf(click(400))).toBeNull()
  })

  it('is not looked for once a touch on the scene was cancelled', () => {
    const clicks = createPressClicks()
    clicks.press(press(100, 2), true)
    clicks.end(new PointerEvent('pointercancel', at(100, 2)))
    expect(clicks.scenePressOf(clickWithoutPointer(100))).toBeNull()
  })

  it.each([
    ['pressed', 100],
    ['let go', 160],
  ])('goes to the scene where a touch that slid was %s, when it names no pointer', (_, x) => {
    const clicks = createPressClicks()
    clicks.press(press(100, 2), true)
    clicks.end(release(160, 2))
    expect(clicks.scenePressOf(clickWithoutPointer(x))).not.toBeNull()
    expect(clicks.scenePressOf(clickWithoutPointer(x))).toBeNull()
  })

  it.each([
    ['tap', 'touch', 3],
    ['mouse press', 'mouse', 1],
  ])('is the page\'s after a %s there, when a touch slid on the scene before and got no click', (_, pointerType, pointerId) => {
    for (const x of [100, 160]) {
      for (const name of [clickWithoutPointer, () => click(x, pointerId)]) {
        const clicks = createPressClicks()
        clicks.press(press(100, 2), true)
        clicks.end(release(160, 2))
        clicks.press(new PointerEvent('pointerdown', at(x, pointerId, pointerType)), false)
        clicks.end(new PointerEvent('pointerup', at(x, pointerId, pointerType)))
        expect(clicks.scenePressOf(name(x))).toBeNull()
      }
    }
  })

  it('is told apart from the click of a key at the same place', () => {
    const clicks = createPressClicks()
    clicks.press(press(100), true)
    expect(clicks.scenePressOf(clickWithoutPointer(100, 0))).toBeNull()
    clicks.end(release(140))
    for (const x of [100, 140]) expect(clicks.scenePressOf(clickWithoutPointer(x, 0))).toBeNull()
    expect(clicks.scenePressOf(click(100))).not.toBeNull()
  })

  it.each([
    ['first', [2, 3]],
    ['last', [3, 2]],
  ])('goes with its own finger when the scene lets go %s', (_, order) => {
    const clicks = createPressClicks()
    clicks.press(press(100, 2), true)
    clicks.press(press(110, 3), false)
    const answers = order.map((pointerId) => {
      const x = pointerId === 2 ? 100 : 110
      clicks.end(release(x, pointerId))
      return clicks.scenePressOf(click(x, pointerId)) !== null
    })
    expect(answers).toEqual(order.map((pointerId) => pointerId === 2))
  })

  it.each([
    ['names its pointer', click],
    ['names no pointer', (x: number) => clickWithoutPointer(x)],
  ])('goes with its own finger when two let go in one order and click in the other, and it %s', (_, clickAt) => {
    const clicks = createPressClicks()
    clicks.press(press(100, 2), true)
    clicks.press(press(200, 3), false)
    clicks.end(release(100, 2))
    clicks.end(release(200, 3))
    expect(clicks.scenePressOf(clickAt(200, 3))).toBeNull()
    expect(clicks.scenePressOf(clickAt(100, 2))).not.toBeNull()
  })

  it('belongs to a finger held through any number of taps that got no click', () => {
    const clicks = createPressClicks()
    clicks.press(press(100, 2), true)
    for (let pointerId = 3; pointerId < 23; pointerId++) {
      clicks.press(press(300, pointerId), false)
      clicks.end(release(300, pointerId))
    }
    clicks.end(release(100, 2))
    expect(clicks.scenePressOf(click(100, 2))).not.toBeNull()
  })

  it('goes to the last release beside it when it names no pressed pointer', () => {
    const clicks = createPressClicks()
    const [first, last] = [press(100, 5), press(100, 6)]
    for (const down of [first, last]) {
      clicks.press(down, true)
      clicks.end(release(100, down.pointerId))
    }
    expect(clicks.scenePressOf(click(100, 5))).toBe(first)
    expect(clicks.scenePressOf(clickWithoutPointer(300))).toBeNull()
    expect(clicks.scenePressOf(click(104, 1))).toBe(last)
  })
})
