// @vitest-environment happy-dom

import { describe, expect, it } from 'vitest'
import { TOUCH_AUTO, touchAllowanceOf } from './touchAction'
import { holdSurfaceTouch, pressWithTouchAllowance } from './surfaceTouchAction'

function allowanceOf(action: string) {
  const root = document.createElement('div')
  root.style.touchAction = action
  document.body.append(root)
  return touchAllowanceOf(root, root)
}

type Finger = { x: number; y: number }

function touch(canvas: HTMLCanvasElement, type: string, fingers: Finger[], cancelable = true, elsewhere: Finger[] = []) {
  const event = new Event(type, { cancelable, bubbles: true })
  const points = (list: Finger[]) => list.map(({ x, y }) => ({ clientX: x, clientY: y }))
  Object.defineProperty(event, 'touches', { value: points([...fingers, ...elsewhere]) })
  Object.defineProperty(event, 'targetTouches', { value: points(fingers) })
  canvas.dispatchEvent(event)
  return event.defaultPrevented
}

const move = (canvas: HTMLCanvasElement, x: number, y: number, cancelable = true) => touch(canvas, 'touchmove', [{ x, y }], cancelable)
const lift = (canvas: HTMLCanvasElement) => touch(canvas, 'touchend', [])

describe('Surface touch arbiter', () => {
  it('leaves a touch alone when no relayed press is recorded', () => {
    const canvas = document.createElement('canvas')
    const hold = holdSurfaceTouch(canvas)
    expect(move(canvas, 100, 160)).toBe(false)
    hold.dispose()
  })

  it('cancels a move the pressed content disallows, and the rest of that gesture', () => {
    const canvas = document.createElement('canvas')
    const hold = holdSurfaceTouch(canvas)
    hold.press(1, allowanceOf('pan-y'), 100, 100)
    expect(move(canvas, 140, 100)).toBe(true)
    expect(move(canvas, 140, 160)).toBe(true)
    hold.release(1)
    lift(canvas)
    hold.dispose()
  })

  it('keeps a move the pressed content allows', () => {
    const canvas = document.createElement('canvas')
    const hold = holdSurfaceTouch(canvas)
    hold.press(1, allowanceOf('pan-y'), 100, 100)
    expect(move(canvas, 100, 140)).toBe(false)
    hold.dispose()
  })

  it('starts the next gesture undecided once every finger lifts', () => {
    const canvas = document.createElement('canvas')
    const hold = holdSurfaceTouch(canvas)
    hold.press(1, allowanceOf('none'), 100, 100)
    expect(move(canvas, 100, 140)).toBe(true)
    hold.release(1)
    lift(canvas)
    hold.press(2, allowanceOf('pan-y'), 100, 100)
    expect(move(canvas, 100, 180)).toBe(false)
    hold.dispose()
  })

  it('starts the next gesture undecided when the canvas finger lifts before a finger resting off the canvas', () => {
    const canvas = document.createElement('canvas')
    const hold = holdSurfaceTouch(canvas)
    const resting = [{ x: 400, y: 400 }]
    hold.press(1, allowanceOf('none'), 100, 100)
    expect(touch(canvas, 'touchmove', [{ x: 100, y: 140 }], true, resting)).toBe(true)
    hold.release(1)
    touch(canvas, 'touchend', [], true, resting)
    hold.press(2, allowanceOf('pan-y'), 100, 100)
    expect(move(canvas, 100, 180)).toBe(false)
    hold.dispose()
  })

  it('forgets a press whose release never came once every canvas finger lifts', () => {
    const canvas = document.createElement('canvas')
    const hold = holdSurfaceTouch(canvas)
    hold.press(1, allowanceOf('none'), 100, 100)
    lift(canvas)
    expect(move(canvas, 100, 180)).toBe(false)
    hold.dispose()
  })

  it('keeps cancelling a gesture after its pressing finger releases while another canvas finger stays down', () => {
    const canvas = document.createElement('canvas')
    const hold = holdSurfaceTouch(canvas)
    hold.press(1, allowanceOf('none'), 100, 100)
    expect(move(canvas, 100, 140)).toBe(true)
    hold.release(1)
    touch(canvas, 'touchend', [{ x: 300, y: 300 }])
    expect(move(canvas, 300, 360)).toBe(true)
    hold.dispose()
  })

  it('cancels a pinch over content that does not allow pinch-zoom', () => {
    const canvas = document.createElement('canvas')
    const hold = holdSurfaceTouch(canvas)
    hold.press(1, allowanceOf('pan-y'), 100, 100)
    expect(touch(canvas, 'touchmove', [{ x: 100, y: 100 }, { x: 200, y: 200 }])).toBe(true)
    hold.dispose()
  })

  it('leaves an uncancellable move to the browser', () => {
    const canvas = document.createElement('canvas')
    const hold = holdSurfaceTouch(canvas)
    hold.press(1, allowanceOf('none'), 100, 100)
    expect(move(canvas, 100, 140, false)).toBe(false)
    hold.dispose()
  })

  it('shares one listener per canvas and keeps it while any Surface holds it', () => {
    const canvas = document.createElement('canvas')
    const first = holdSurfaceTouch(canvas)
    const second = holdSurfaceTouch(canvas)
    second.press(1, allowanceOf('none'), 100, 100)
    first.dispose()
    expect(move(canvas, 100, 140)).toBe(true)
    second.release(1)
    lift(canvas)
    second.dispose()
    const third = holdSurfaceTouch(canvas)
    expect(move(canvas, 100, 180)).toBe(false)
    third.dispose()
  })

  it('forgets a disposed Surface’s presses', () => {
    const canvas = document.createElement('canvas')
    const kept = holdSurfaceTouch(canvas)
    const gone = holdSurfaceTouch(canvas)
    gone.press(1, allowanceOf('none'), 100, 100)
    gone.dispose()
    expect(move(canvas, 100, 140)).toBe(false)
    kept.dispose()
  })
})

describe('touch allowance at contact', () => {
  it('reads the pressed content before its own pointerdown handler restyles it', () => {
    const root = document.createElement('div')
    const dial = document.createElement('div')
    dial.style.touchAction = 'none'
    dial.addEventListener('pointerdown', () => { dial.style.touchAction = 'auto' })
    root.append(dial)
    document.body.append(root)
    const { result, allowed } = pressWithTouchAllowance(root, () => dial.dispatchEvent(new Event('pointerdown', { bubbles: true })))
    expect(result).toBe(true)
    expect(allowed).toBe(0)
    expect(touchAllowanceOf(root, dial)).toBe(TOUCH_AUTO)
  })

  it('reads auto when the press reaches no content', () => {
    const root = document.createElement('div')
    document.body.append(root)
    expect(pressWithTouchAllowance(root, () => null).allowed).toBe(TOUCH_AUTO)
  })
})
