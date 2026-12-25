// @vitest-environment happy-dom

import { forwardPointer, type ForwardPointerSample } from '@munari/core'
import { createElement, useRef, type RefObject } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it } from 'vitest'
import { useSurfacePressRelease } from './surfacePressRelease'

function press(pointerId = 1): ForwardPointerSample {
  return { pointerId, pointerType: 'mouse', isPrimary: true, button: 0, buttons: 1, pressure: 0.5, width: 1, height: 1, tiltX: 0, tiltY: 0, twist: 0, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false }
}

let unmount = () => {}
afterEach(() => {
  unmount()
  document.body.replaceChildren()
})

function mountWatcher() {
  const rendered: Array<{ pressedRef: RefObject<ForwardPointerSample | null>; mayPress: (pointerId: number) => boolean }> = []
  const content = document.createElement('div')
  content.getBoundingClientRect = () => new DOMRect(0, 0, 100, 100)
  document.body.append(content)
  function Watcher() {
    const pressedRef = useRef<ForwardPointerSample | null>(null)
    const elementRef = useRef<HTMLElement | null>(content)
    const mayPress = useSurfacePressRelease(pressedRef, elementRef, () => { pressedRef.current = null }, null)
    rendered.push({ pressedRef, mayPress })
    return null
  }
  const root = createRoot(document.createElement('div'))
  flushSync(() => root.render(createElement(Watcher)))
  unmount = () => flushSync(() => root.unmount())
  const watcher = rendered.at(-1)
  if (!watcher) throw new Error('the watcher never rendered')
  return { ...watcher, content }
}

const release = () => document.dispatchEvent(new PointerEvent('pointerup', { pointerId: 1, bubbles: true }))
const nextTask = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('useSurfacePressRelease', () => {
  it('closes a press whose release the mesh never heard', async () => {
    const { pressedRef } = mountWatcher()
    pressedRef.current = press()
    release()
    await nextTask()
    expect(pressedRef.current).toBeNull()
  })

  it('closes a cancelled press at once, with one pointercancel for the content', () => {
    const { pressedRef, content } = mountWatcher()
    const cancels: Event[] = []
    content.addEventListener('pointercancel', (event) => cancels.push(event))
    forwardPointer(content, 0.5, 0.5, 'down', press())
    pressedRef.current = press()
    document.dispatchEvent(new PointerEvent('pointercancel', { pointerId: 1, bubbles: true }))
    expect(pressedRef.current).toBeNull()
    expect(cancels).toHaveLength(1)
  })

  it('leaves a new press by the same pointer open when the last release ends before its timer', async () => {
    const { pressedRef } = mountWatcher()
    pressedRef.current = press()
    release()
    pressedRef.current = null
    const next = press()
    pressedRef.current = next
    await nextTask()
    expect(pressedRef.current).toBe(next)
  })

  it('lets a second finger press once a slide has been cancelled, and not while the first is down', () => {
    const { pressedRef, mayPress } = mountWatcher()
    pressedRef.current = press(1)
    expect(mayPress(2)).toBe(false)
    expect(pressedRef.current).not.toBeNull()
    document.dispatchEvent(new PointerEvent('pointercancel', { pointerId: 1, bubbles: true }))
    expect(mayPress(2)).toBe(true)
    expect(pressedRef.current).toBeNull()
  })
})
