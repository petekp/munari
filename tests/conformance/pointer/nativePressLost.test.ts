// @vitest-environment happy-dom
import { ACTIVE_ATTR, HOVER_ATTR, createNativePointerRig, nativeRideStyle } from '@munari/core'
import { afterEach, expect, it, vi } from 'vitest'

afterEach(() => {
  vi.restoreAllMocks()
  document.body.replaceChildren()
})

function pressButton() {
  const host = document.createElement('canvas')
  const root = document.createElement('div')
  const button = document.createElement('button')
  root.append(button)
  host.append(root)
  document.body.append(host)
  const rig = createNativePointerRig(host, root, document.createElement('canvas'))
  rig.ride(nativeRideStyle('matrix3d(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1)', 1))
  button.dispatchEvent(new PointerEvent('pointerover', { bubbles: true, pointerId: 1 }))
  button.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 1, buttons: 1 }))
  const stamped = (attr: string) => [root, button].map((el) => el.hasAttribute(attr))
  expect(stamped(ACTIVE_ATTR)).toEqual([true, true])
  return { rig, button, stamped }
}

it.each(['the window losing focus', 'the page being hidden'])('the native route drops data-active on %s and keeps data-hover', (cause) => {
  const { rig, stamped } = pressButton()

  if (cause === 'the window losing focus') window.dispatchEvent(new Event('blur'))
  else {
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    document.dispatchEvent(new Event('visibilitychange'))
  }

  expect(stamped(ACTIVE_ATTR)).toEqual([false, false])
  expect(stamped(HOVER_ATTR)).toEqual([true, true])
  rig.park()
})

it.each([
  { when: 'a right press opened the context menu', buttons: 2, stays: false },
  { when: 'a Ctrl+click opened the context menu', buttons: 1, stays: false },
  { when: 'the canvas got a copy of the context menu event', buttons: 2, isCopied: true, stays: false },
  { when: 'the next event is a press on the page', buttons: 2, next: 'pointerdown', held: 1, stays: false },
  { when: 'the page prevented the context menu', buttons: 2, isPrevented: true, stays: true },
  { when: 'the button is still down after the context menu event', buttons: 2, held: 2, stays: true },
  { when: 'the context menu came with no button held', buttons: 0, stays: true },
])('data-active after the next event, when $when: $stays', ({ buttons, isPrevented = false, isCopied = false, next = 'pointermove', held = 0, stays }) => {
  const { rig, button, stamped } = pressButton()
  const send = (target: Element, event: MouseEvent) => {
    Object.defineProperty(event, 'isTrusted', { value: true })
    target.dispatchEvent(event)
  }
  button.addEventListener('contextmenu', (event) => { if (isPrevented) event.preventDefault() })

  send(button, new MouseEvent('contextmenu', { bubbles: true, cancelable: true, buttons }))
  if (isCopied) button.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, buttons }))
  expect(stamped(ACTIVE_ATTR)).toEqual([true, true])
  send(document.body, new PointerEvent(next, { bubbles: true, pointerId: 1, pointerType: 'mouse', button: next === 'pointerdown' ? 0 : -1, buttons: held }))
  expect(stamped(ACTIVE_ATTR)).toEqual([stays, stays])
  rig.park()
})
