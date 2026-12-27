// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest'
import { clearPointerState, forwardPointer, forwardWheel } from '@munari/core'
import { installForwardFixture, pointerSample, root, settle, TRIGGER_BOX, uvOf } from './forwardFixture'

installForwardFixture()
afterEach(() => vi.unstubAllGlobals())

const KINDS = ['pointerover', 'pointermove', 'pointerdown', 'pointerup', 'pointercancel', 'mousemove', 'mousedown', 'mouseup', 'click', 'wheel']
const { u, v, x, y } = uvOf(...TRIGGER_BOX)

function whileHandling(type: string, at: number, act: () => void) {
  const event = type === 'scroll' ? new Event(type) : new PointerEvent(type)
  Object.defineProperty(event, 'timeStamp', { value: at })
  vi.stubGlobal('event', event)
  act()
  vi.stubGlobal('event', undefined)
}

function heardTimes() {
  const heard: { type: string; at: number }[] = []
  for (const type of KINDS) root.addEventListener(type, ({ timeStamp }) => heard.push({ type, at: timeStamp }))
  return heard
}

it('gives each relayed event the time of the event the hand made', () => {
  const heard = heardTimes()
  whileHandling('pointermove', 11, () => forwardPointer(root, u, v, 'move', pointerSample()))
  whileHandling('pointerdown', 22, () => forwardPointer(root, u, v, 'down', pointerSample({ buttons: 1 })))
  whileHandling('pointerup', 33, () => forwardPointer(root, u, v, 'up', pointerSample()))
  whileHandling('wheel', 44, () => forwardWheel(root, x, y, { deltaX: 0, deltaY: 1 }))
  whileHandling('pointerdown', 55, () => forwardPointer(root, u, v, 'down', pointerSample({ buttons: 1 })))
  whileHandling('pointercancel', 66, () => forwardPointer(root, u, v, 'cancel', pointerSample()))

  const timesOf = (type: string) => [...new Set(heard.filter((event) => event.type === type).map(({ at }) => at))]
  expect(Object.fromEntries(KINDS.map((type) => [type, timesOf(type)]))).toEqual({
    pointerover: [11],
    pointermove: [11],
    pointerdown: [22, 55],
    pointerup: [33],
    pointercancel: [66],
    mousemove: [11],
    mousedown: [22, 55],
    mouseup: [33],
    click: [33],
    wheel: [44],
  })
})

it('lets React Three Fiber copy the time with the other fields', () => {
  const fields: string[] = []
  root.addEventListener('pointerdown', (event) => {
    for (const field in event) fields.push(field)
  })
  whileHandling('pointerdown', 22, () => forwardPointer(root, u, v, 'down', pointerSample({ buttons: 1 })))
  expect(fields).toContain('timeStamp')
})

it('leaves its own time on an event that no event of the hand led to', async () => {
  const heard = heardTimes()
  const before = performance.now()
  whileHandling('scroll', 5, () => forwardPointer(root, u, v, 'move', pointerSample()))
  whileHandling('pointermove', 7, () => clearPointerState(root))
  await settle()
  forwardPointer(root, u, v, 'move', pointerSample())
  expect(heard.map(({ type }) => type)).toContain('pointermove')
  expect(heard.filter(({ at }) => !(at >= before))).toEqual([])
})
