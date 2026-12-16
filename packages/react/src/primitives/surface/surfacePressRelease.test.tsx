// @vitest-environment happy-dom

import type { ForwardPointerSample } from '@munari/core'
import { createElement, useRef, type RefObject } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it } from 'vitest'
import { useSurfacePressRelease } from './surfacePressRelease'

function press(): ForwardPointerSample {
  return { pointerId: 1, pointerType: 'mouse', isPrimary: true, button: 0, buttons: 1, pressure: 0.5, width: 1, height: 1, tiltX: 0, tiltY: 0, twist: 0, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false }
}

let unmount = () => {}
afterEach(() => unmount())

function mountWatcher() {
  const rendered: Array<RefObject<ForwardPointerSample | null>> = []
  const content = document.createElement('div')
  function Watcher() {
    const pressedRef = useRef<ForwardPointerSample | null>(null)
    const elementRef = useRef<HTMLElement | null>(content)
    rendered.push(pressedRef)
    useSurfacePressRelease(pressedRef, elementRef, () => { pressedRef.current = null }, null)
    return null
  }
  const root = createRoot(document.createElement('div'))
  flushSync(() => root.render(createElement(Watcher)))
  unmount = () => flushSync(() => root.unmount())
  const pressedRef = rendered.at(-1)
  if (!pressedRef) throw new Error('the watcher never rendered its pressed ref')
  return pressedRef
}

const release = () => document.dispatchEvent(new PointerEvent('pointerup', { pointerId: 1, bubbles: true }))
const nextTask = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('useSurfacePressRelease', () => {
  it('closes a press whose release the mesh never heard', async () => {
    const pressedRef = mountWatcher()
    pressedRef.current = press()
    release()
    await nextTask()
    expect(pressedRef.current).toBeNull()
  })

  it('leaves a new press by the same pointer open when the last release ends before its timer', async () => {
    const pressedRef = mountWatcher()
    pressedRef.current = press()
    release()
    pressedRef.current = null
    const next = press()
    pressedRef.current = next
    await nextTask()
    expect(pressedRef.current).toBe(next)
  })
})
