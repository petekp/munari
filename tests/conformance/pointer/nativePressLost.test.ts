// @vitest-environment happy-dom
import { ACTIVE_ATTR, HOVER_ATTR, createNativePointerRig, nativeRideStyle } from '@munari/core'
import { afterEach, expect, it, vi } from 'vitest'

afterEach(() => {
  vi.restoreAllMocks()
  document.body.replaceChildren()
})

it.each(['the window losing focus', 'the page being hidden'])('the native route drops data-active on %s and keeps data-hover', (cause) => {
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

  if (cause === 'the window losing focus') window.dispatchEvent(new Event('blur'))
  else {
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    document.dispatchEvent(new Event('visibilitychange'))
  }

  expect(stamped(ACTIVE_ATTR)).toEqual([false, false])
  expect(stamped(HOVER_ATTR)).toEqual([true, true])
  rig.park()
})
