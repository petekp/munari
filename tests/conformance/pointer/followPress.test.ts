// @vitest-environment happy-dom
import { followPress, relay } from '@munari/core'
import { afterEach, expect, it, vi } from 'vitest'

afterEach(() => {
  vi.restoreAllMocks()
  document.body.replaceChildren()
})

function trusted<T extends Event>(event: T): T {
  Object.defineProperty(event, 'isTrusted', { value: true })
  return event
}

function pointer(type: string, init: PointerEventInit = {}) {
  return trusted(new PointerEvent(type, { bubbles: true, pointerId: 1, pointerType: 'mouse', button: type === 'pointermove' ? -1 : 0, ...init }))
}

function send(type: string, init?: PointerEventInit) {
  const event = pointer(type, init)
  document.body.dispatchEvent(event)
  return event
}

function press(init?: PointerEventInit) {
  const moves: PointerEvent[] = []
  const ends: (PointerEvent | null)[] = []
  const start = pointer('pointerdown', { buttons: 1, ...init })
  const followed = followPress(start, { move: (event) => moves.push(event), end: (release) => ends.push(release) })
  return { moves, ends, followed }
}

function capturingElement() {
  const element = document.createElement('div')
  document.body.append(element)
  let isHeld = false
  element.setPointerCapture = () => { isHeld = true }
  element.releasePointerCapture = () => { isHeld = false }
  element.hasPointerCapture = () => isHeld
  return element
}

it('delivers the held moves and then the release, once', () => {
  const { moves, ends } = press()
  const move = send('pointermove', { buttons: 1 })
  const release = send('pointerup')
  send('pointermove', { buttons: 1 })
  send('pointerup')
  expect(moves).toEqual([move])
  expect(ends).toEqual([release])
})

it('hears a press whose events are stopped at the document', () => {
  const stop = (event: Event) => event.stopImmediatePropagation()
  document.addEventListener('pointerup', stop, true)
  const { ends } = press()
  const release = send('pointerup')
  document.removeEventListener('pointerup', stop, true)
  expect(ends).toEqual([release])
})

it('ignores another pointer and events the browser did not send', () => {
  const { moves, ends } = press()
  send('pointermove', { pointerId: 2, buttons: 1 })
  send('pointerup', { pointerId: 2 })
  send('pointerdown', { pointerId: 2, buttons: 1 })
  document.body.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerId: 1, buttons: 0 }))
  document.body.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 1 }))
  expect(moves).toEqual([])
  expect(ends).toEqual([])
})

it.each([
  { name: 'main', button: 0, buttons: 1 },
  { name: 'middle', button: 1, buttons: 4 },
  { name: 'right', button: 2, buttons: 2 },
  { name: 'eraser', button: 5, buttons: 32 },
])('follows the $name button through a second one', ({ button, buttons }) => {
  const other = 8
  const { moves, ends } = press({ button, buttons })
  send('pointermove', { buttons })
  send('pointermove', { button: 3, buttons: buttons | other })
  expect(moves).toHaveLength(2)
  const release = send('pointermove', { button, buttons: other })
  expect(ends).toEqual([release])
})

it('takes one move with no button held as the start of a release', () => {
  const { moves, ends } = press()
  send('pointermove', { buttons: 0 })
  expect(ends).toEqual([])
  const release = send('pointerup')
  expect(moves).toEqual([])
  expect(ends).toEqual([release])
})

it.each([
  ['a second move with no button held', () => { send('pointermove'); send('pointermove') }],
  ['a new press after a move with no button held', () => { send('pointermove'); send('pointerdown', { buttons: 1 }) }],
  ['a new press', () => send('pointerdown', { buttons: 1 })],
  ['a pointercancel', () => send('pointercancel')],
  ['the window losing focus', () => window.dispatchEvent(new Event('blur'))],
  ['the page being hidden', () => {
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    document.dispatchEvent(new Event('visibilitychange'))
  }],
  ['a context menu that took the release', () => {
    document.body.dispatchEvent(trusted(new MouseEvent('contextmenu', { bubbles: true, buttons: 3 })))
    send('pointermove')
  }],
])('ends without a release at %s', (_, lose) => {
  const { moves, ends } = press()
  lose()
  expect(ends).toEqual([null])
  send('pointermove', { buttons: 1 })
  send('pointerup')
  expect(moves).toEqual([])
  expect(ends).toEqual([null])
})

it('cancels once', () => {
  const { ends, followed } = press()
  followed.cancel()
  followed.cancel()
  send('pointerup')
  expect(ends).toEqual([null])
})

it.each(['pointerup', 'pointercancel'])('holds the pointer until %s', (type) => {
  const element = capturingElement()
  const { followed } = press()
  followed.capture(element)
  expect(element.hasPointerCapture(1)).toBe(true)
  send(type)
  expect(element.hasPointerCapture(1)).toBe(false)
  followed.capture(element)
  expect(element.hasPointerCapture(1)).toBe(false)
})

it.each([
  { name: 'Ctrl+click', init: { ctrlKey: true, buttons: 1 } },
  { name: 'right press', init: { button: 2, buttons: 2 } },
])('a $name holds the pointer from its first drag move', ({ init }) => {
  const element = capturingElement()
  const { followed } = press(init)
  followed.capture(element)
  expect(element.hasPointerCapture(1)).toBe(false)
  send('pointermove', { buttons: init.buttons })
  expect(element.hasPointerCapture(1)).toBe(true)
})

it('follows a forwarded press by the real pointer and does not hold it', () => {
  const element = capturingElement()
  const ends: (PointerEvent | null)[] = []
  element.addEventListener('pointerdown', (event) => {
    followPress(event, { end: (release) => ends.push(release) }).capture(element)
  })
  relay(element, new PointerEvent('pointerdown', { bubbles: true, pointerId: 1, buttons: 1 }))
  expect(element.hasPointerCapture(1)).toBe(false)
  const release = send('pointerup')
  expect(ends).toEqual([release])
})
