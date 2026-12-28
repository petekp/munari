// @vitest-environment happy-dom

import { captureEngine, setCaptureEngine } from '@munari/core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TOUCH_AUTO, touchAllowanceOf } from './touchAction'
import { hearPageTouches, holdSurfaceTouch, pressWithTouchAllowance } from './surfaceTouchAction'

const touchScreen = Object.assign(new EventTarget(), { matches: true })
let frames = new Map<number, () => void>()
let lastFrame = 0
vi.stubGlobal('matchMedia', () => touchScreen)
vi.stubGlobal('requestAnimationFrame', (run: () => void) => {
  frames.set(++lastFrame, run)
  return lastFrame
})
vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id))

function frame() {
  const due = frames
  frames = new Map()
  for (const run of due.values()) run()
}

afterEach(() => {
  setCaptureEngine(null)
  touchScreen.matches = true
  document.body.replaceChildren()
})

function presenterOn(canvas: HTMLCanvasElement, content: HTMLElement) {
  const state = { hears: true, isRelayed: true, top: 0 }
  document.body.append(content)
  const hold = holdSurfaceTouch(canvas, {
    content: () => (state.hears ? content : null),
    isRelayed: () => state.isRelayed,
    cover: () => ({ left: 0, top: state.top, right: 100, bottom: state.top + 100 }),
  })
  frame()
  const drags = () => {
    hold.press(1, allowanceOf('none'), 100, 100)
    land(canvas, 100, 100)
    const cancelled = move(canvas, 100, 140)
    hold.release(1)
    lift(canvas)
    frame()
    return cancelled
  }
  return { hold, state, drags }
}

function canvasOf(height: number) {
  const canvas = document.createElement('canvas')
  canvas.getBoundingClientRect = () => new DOMRect(0, -scrollTop, 200, height)
  document.body.append(canvas)
  return canvas
}
let scrollTop = 0

function restricting() {
  const content = document.createElement('div')
  content.style.touchAction = 'none'
  return content
}

const holdRestricting = (canvas: HTMLCanvasElement) => {
  canvas.getBoundingClientRect = () => new DOMRect(0, 0, 200, 200)
  return presenterOn(canvas, restricting()).hold
}

function allowanceOf(action: string) {
  const root = document.createElement('div')
  root.style.touchAction = action
  document.body.append(root)
  return touchAllowanceOf(root, root)
}

type Finger = { x: number; y: number; id?: number }

function touch(target: EventTarget, type: string, changed: Finger[], down: Finger[] = changed, cancelable = true) {
  const event = new Event(type, { cancelable, bubbles: true })
  const points = (list: Finger[]) => list.map(({ x, y, id = 1 }) => ({ identifier: id, clientX: x, clientY: y }))
  Object.defineProperty(event, 'touches', { value: points(down) })
  Object.defineProperty(event, 'changedTouches', { value: points(changed) })
  target.dispatchEvent(event)
  return event.defaultPrevented
}

const land = (target: EventTarget, x: number, y: number) => touch(target, 'touchstart', [{ x, y }])
const move = (target: EventTarget, x: number, y: number, cancelable = true) => touch(target, 'touchmove', [{ x, y }], [{ x, y }], cancelable)
const lift = (target: EventTarget) => touch(target, 'touchend', [{ x: 0, y: 0 }], [])

describe('Surface touch arbiter', () => {
  it('leaves a touch alone when no relayed press is recorded', () => {
    const canvas = document.createElement('canvas')
    const hold = holdRestricting(canvas)
    expect(move(canvas, 100, 160)).toBe(false)
    hold.dispose()
  })

  it('cancels a move the pressed content disallows, and the rest of that gesture', () => {
    const canvas = document.createElement('canvas')
    const hold = holdRestricting(canvas)
    hold.press(1, allowanceOf('pan-y'), 100, 100)
    land(canvas, 100, 100)
    expect(move(canvas, 140, 100)).toBe(true)
    expect(move(canvas, 140, 160)).toBe(true)
    hold.release(1)
    lift(canvas)
    hold.dispose()
  })

  it('keeps a move the pressed content allows', () => {
    const canvas = document.createElement('canvas')
    const hold = holdRestricting(canvas)
    hold.press(1, allowanceOf('pan-y'), 100, 100)
    land(canvas, 100, 100)
    expect(move(canvas, 100, 140)).toBe(false)
    hold.dispose()
  })

  it('starts the next gesture undecided once every finger lifts', () => {
    const canvas = document.createElement('canvas')
    const hold = holdRestricting(canvas)
    hold.press(1, allowanceOf('none'), 100, 100)
    land(canvas, 100, 100)
    expect(move(canvas, 100, 140)).toBe(true)
    hold.release(1)
    lift(canvas)
    hold.press(2, allowanceOf('pan-y'), 100, 100)
    land(canvas, 100, 100)
    expect(move(canvas, 100, 180)).toBe(false)
    hold.dispose()
  })

  it('starts the next gesture undecided when the canvas finger lifts before a finger resting off the canvas', () => {
    const canvas = document.createElement('canvas')
    const hold = holdRestricting(canvas)
    const resting = { x: 400, y: 400, id: 9 }
    hold.press(1, allowanceOf('none'), 100, 100)
    touch(canvas, 'touchstart', [{ x: 100, y: 100 }], [resting, { x: 100, y: 100 }])
    expect(touch(canvas, 'touchmove', [{ x: 100, y: 140 }], [resting, { x: 100, y: 140 }])).toBe(true)
    hold.release(1)
    touch(canvas, 'touchend', [{ x: 100, y: 140 }], [resting])
    hold.press(2, allowanceOf('pan-y'), 100, 100)
    land(canvas, 100, 100)
    expect(move(canvas, 100, 180)).toBe(false)
    hold.dispose()
  })

  it('forgets a press whose release never came once every canvas finger lifts', () => {
    const canvas = document.createElement('canvas')
    const hold = holdRestricting(canvas)
    hold.press(1, allowanceOf('none'), 100, 100)
    land(canvas, 100, 100)
    lift(canvas)
    expect(move(canvas, 100, 180)).toBe(false)
    hold.dispose()
  })

  it('keeps cancelling a gesture after its pressing finger releases while another canvas finger stays down', () => {
    const canvas = document.createElement('canvas')
    const hold = holdRestricting(canvas)
    hold.press(1, allowanceOf('none'), 100, 100)
    land(canvas, 100, 100)
    expect(move(canvas, 100, 140)).toBe(true)
    const other = { x: 300, y: 300, id: 2 }
    touch(canvas, 'touchstart', [other], [{ x: 100, y: 140 }, other])
    hold.release(1)
    touch(canvas, 'touchend', [{ x: 100, y: 140 }], [other])
    expect(touch(canvas, 'touchmove', [{ ...other, y: 360 }])).toBe(true)
    hold.dispose()
  })

  it('cancels a pinch over content that does not allow pinch-zoom', () => {
    const canvas = document.createElement('canvas')
    const hold = holdRestricting(canvas)
    hold.press(1, allowanceOf('pan-y'), 100, 100)
    land(canvas, 100, 100)
    const pinch = [{ x: 100, y: 100 }, { x: 200, y: 200, id: 2 }]
    touch(canvas, 'touchstart', pinch.slice(1), pinch)
    expect(touch(canvas, 'touchmove', pinch)).toBe(true)
    hold.dispose()
  })

  it('leaves an uncancellable move to the browser', () => {
    const canvas = document.createElement('canvas')
    const hold = holdRestricting(canvas)
    hold.press(1, allowanceOf('none'), 100, 100)
    land(canvas, 100, 100)
    expect(move(canvas, 100, 140, false)).toBe(false)
    hold.dispose()
  })

  it('gives each finger the allowance of its own press', () => {
    const canvas = document.createElement('canvas')
    const hold = holdRestricting(canvas)
    const second = { x: 300, y: 100, id: 2 }
    hold.press(1, allowanceOf('pan-y pinch-zoom'), 100, 100)
    land(canvas, 100, 100)
    hold.press(2, allowanceOf('pan-x pinch-zoom'), 300, 100)
    touch(canvas, 'touchstart', [second], [{ x: 100, y: 100 }, second])
    hold.release(2)
    touch(canvas, 'touchend', [second], [{ x: 100, y: 100 }])
    expect(move(canvas, 100, 140)).toBe(false)
    expect(move(canvas, 140, 100)).toBe(true)
    hold.dispose()
  })

  it('hears a touch that landed on the page only while a gate keeps the canvas clear', () => {
    const canvas = document.createElement('canvas')
    const page = document.createElement('p')
    document.body.append(canvas, page)
    const hold = holdRestricting(canvas)
    const swipe = () => {
      hold.press(1, allowanceOf('none'), 100, 100)
      land(page, 100, 100)
      const cancelled = move(page, 100, 140)
      hold.release(1)
      lift(page)
      return cancelled
    }
    expect(swipe()).toBe(false)
    const stop = hearPageTouches(canvas)
    frame()
    expect(swipe()).toBe(true)
    land(page, 100, 100)
    expect(move(page, 100, 140)).toBe(false)
    lift(page)
    stop()
    expect(swipe()).toBe(false)
    hold.dispose()
  })

  it('shares one listener per canvas and keeps it while any Surface holds it', () => {
    const canvas = document.createElement('canvas')
    const first = holdRestricting(canvas)
    const second = holdRestricting(canvas)
    second.press(1, allowanceOf('none'), 100, 100)
    land(canvas, 100, 100)
    first.dispose()
    expect(move(canvas, 100, 140)).toBe(true)
    second.release(1)
    lift(canvas)
    second.dispose()
    const third = holdRestricting(canvas)
    expect(move(canvas, 100, 180)).toBe(false)
    third.dispose()
  })

  it.each([
    { native: false, whilePressed: 'none' },
    { native: true, whilePressed: 'text' },
  ])('sets the canvas to $whilePressed selection while a finger presses content, with native capture $native', ({ native, whilePressed }) => {
    setCaptureEngine({ ...captureEngine(), native })
    const canvas = document.createElement('canvas')
    const written = new Map([['-webkit-user-select', 'text']])
    Object.defineProperty(canvas, 'style', { value: {
      getPropertyValue: (name: string) => written.get(name) ?? '',
      setProperty: (name: string, value: string) => written.set(name, value),
    } })
    const hold = holdRestricting(canvas)
    hold.press(1, TOUCH_AUTO, 100, 100)
    hold.press(2, allowanceOf('none'), 150, 100)
    hold.release(1)
    expect(written.get('-webkit-user-select')).toBe(whilePressed)
    hold.dispose()
    expect(written.get('-webkit-user-select')).toBe('text')
  })

  it('forgets a disposed Surface’s presses', () => {
    const canvas = document.createElement('canvas')
    const kept = holdRestricting(canvas)
    const gone = holdRestricting(canvas)
    gone.press(1, allowanceOf('none'), 100, 100)
    land(canvas, 100, 100)
    gone.dispose()
    expect(move(canvas, 100, 140)).toBe(false)
    kept.dispose()
  })
})

describe('when a canvas listens for touches', () => {
  it('listens only while the content restricts touch', async () => {
    const content = document.createElement('div')
    const dial = document.createElement('i')
    dial.style.cssText = 'display: block; touch-action: manipulation'
    content.append(dial)
    const { hold, drags } = presenterOn(canvasOf(200), content)
    expect(drags()).toBe(false)
    dial.style.touchAction = 'pan-y'
    await Promise.resolve()
    frame()
    expect(drags()).toBe(true)
    hold.dispose()
  })

  it.each([
    { finger: 'canvas', heardOnPage: false },
    { finger: 'page', heardOnPage: true },
  ] as const)('listens while a control stands on content that restricts nothing, where its finger lands: the $finger', ({ finger, heardOnPage }) => {
    const canvas = canvasOf(200)
    const page = document.createElement('p')
    document.body.append(page)
    const state = { control: true }
    const hold = holdSurfaceTouch(canvas, {
      content: () => null,
      isRelayed: () => false,
      control: () => (state.control ? finger : null),
      cover: () => ({ left: 0, top: 0, right: 100, bottom: 100 }),
    })
    const drags = (target: HTMLElement) => {
      hold.press(1, allowanceOf('none'), 100, 100)
      land(target, 100, 100)
      const cancelled = move(target, 100, 140)
      hold.release(1)
      lift(target)
      return cancelled
    }
    frame()
    expect([drags(canvas), drags(page)]).toEqual([true, heardOnPage])
    state.control = false
    hold.drew()
    frame()
    expect(drags(canvas)).toBe(false)
    hold.dispose()
  })

  it('listens for a slider only while its touches are relayed, and for a declared touch-action on every route', () => {
    const content = document.createElement('div')
    const slider = document.createElement('input')
    slider.type = 'range'
    content.append(slider)
    const { hold, state, drags } = presenterOn(canvasOf(200), content)
    expect(drags()).toBe(true)
    state.isRelayed = false
    hold.drew()
    frame()
    expect(drags()).toBe(false)
    hold.dispose()

    const declared = presenterOn(canvasOf(200), restricting())
    declared.state.isRelayed = false
    declared.hold.drew()
    frame()
    expect(declared.drags()).toBe(true)
    declared.hold.dispose()
  })

  it('listens only on a device with a touch screen', () => {
    touchScreen.matches = false
    const { hold, drags } = presenterOn(canvasOf(200), restricting())
    expect(drags()).toBe(false)
    touchScreen.matches = true
    touchScreen.dispatchEvent(new Event('change'))
    frame()
    expect(drags()).toBe(true)
    hold.dispose()
  })

  it('stops once the presenter hears no presses, but not during a gesture', () => {
    const canvas = canvasOf(200)
    const { hold, state, drags } = presenterOn(canvas, restricting())
    hold.press(1, allowanceOf('none'), 100, 100)
    land(canvas, 100, 100)
    expect(move(canvas, 100, 140)).toBe(true)
    state.hears = false
    hold.drew()
    frame()
    expect(move(canvas, 100, 160)).toBe(true)
    hold.release(1)
    lift(canvas)
    expect(drags()).toBe(false)
    hold.dispose()
  })

  it('listens for a card on a tall canvas only while the window is near it', () => {
    scrollTop = 0
    const { hold, state, drags } = presenterOn(canvasOf(innerHeight * 4), restricting())
    state.top = innerHeight * 3
    hold.drew()
    frame()
    expect(drags()).toBe(false)
    scrollTop = innerHeight * 2.5
    document.dispatchEvent(new Event('scroll'))
    frame()
    expect(drags()).toBe(true)
    scrollTop = 0
    hold.dispose()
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
