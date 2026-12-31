// @vitest-environment happy-dom
import { createNativePointerRig, nativeRideStyle } from '@munari/core'
import { afterEach, expect, it } from 'vitest'

afterEach(() => document.body.replaceChildren())

function send(target: Element, type: string, pointerType: string, { pointerId, detail } = { pointerId: 3, detail: 1 }) {
  const event = new PointerEvent(type, { bubbles: true, cancelable: true, pointerId, detail, pointerType, isPrimary: true })
  Object.defineProperty(event, 'isTrusted', { value: true })
  target.dispatchEvent(event)
}

it.each([
  { closes: true, stops: false, hears: [] },
  { closes: true, stops: true, hears: [] },
  { closes: false, stops: false, hears: ['mousedown', 'mouseup', 'click'] },
])('a tap reaches what stands behind lifted content only while the content stays: $closes $stops', ({ closes, stops, hears }) => {
  const host = document.createElement('canvas')
  const root = document.createElement('div')
  const close = document.createElement('button')
  const behind = document.createElement('button')
  root.append(close)
  host.append(root)
  document.body.append(behind, host)
  const rig = createNativePointerRig(host, root, document.createElement('canvas'))
  rig.ride(nativeRideStyle('matrix3d(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1)', 1))
  close.addEventListener('pointerdown', (event) => {
    if (stops) event.stopPropagation()
    if (closes) host.remove()
  })
  const heard: string[] = []
  for (const type of ['mousedown', 'mouseup', 'click']) behind.addEventListener(type, () => heard.push(type))

  send(close, 'pointerdown', 'touch')
  send(behind, 'click', '', { pointerId: -1, detail: 0 })
  expect(heard).toEqual(['click'])
  heard.length = 0
  for (const type of ['mousedown', 'mouseup', 'click']) send(behind, type, 'touch')
  expect(heard).toEqual(hears)

  send(behind, 'click', 'touch')
  expect(heard).toEqual([...hears, 'click'])
  rig.park()
})
