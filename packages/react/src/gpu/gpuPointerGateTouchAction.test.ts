// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi } from 'vitest'
import { installPointerGate } from './gpuPointerGate'
import { makeTestSurface, stubView, trusted } from './gpuTestDoubles'

afterEach(() => {
  vi.restoreAllMocks()
  document.body.replaceChildren()
})

vi.stubGlobal('matchMedia', () => Object.assign(new EventTarget(), { matches: true }))

async function swipeOverContent(id: string, touchAction: string, pointerType = 'touch') {
  const { host, canvas } = stubView(id)
  const content = document.createElement('div')
  content.style.touchAction = touchAction
  content.getBoundingClientRect = () => new DOMRect(0, 0, 100, 100)
  const page = document.createElement('p')
  document.body.append(page, canvas, content)
  vi.spyOn(document, 'elementFromPoint').mockReturnValue(canvas)
  const unregister = host.registerSurface(makeTestSurface({ element: () => content }))
  const gate = installPointerGate(host, canvas, 'surfaces')
  await new Promise(requestAnimationFrame)
  const pointer = (type: string, clientY: number, buttons: number) =>
    page.dispatchEvent(trusted(new PointerEvent(type, { bubbles: true, cancelable: true, pointerType, pointerId: 5, isPrimary: true, clientX: 400, clientY, buttons })))
  const touch = (type: string, clientY: number, down = true) => {
    const event = new Event(type, { bubbles: true, cancelable: true })
    const finger = { identifier: 1, clientX: 400, clientY }
    Object.defineProperty(event, 'touches', { value: down ? [finger] : [] })
    Object.defineProperty(event, 'changedTouches', { value: [finger] })
    page.dispatchEvent(event)
    return event.defaultPrevented
  }
  pointer('pointerdown', 300, 1)
  touch('touchstart', 300)
  const cancelled = touch('touchmove', 260)
  pointer('pointerup', 260, 0)
  touch('touchend', 260, false)
  touch('touchstart', 300)
  const nextCancelled = touch('touchmove', 260)
  gate.dispose()
  unregister()
  host.canvas = null
  return { cancelled, nextCancelled }
}

describe('a touch on /gpu Surface content', () => {
  it('keeps the page still when the content allows no panning, and frees the next touch beside it', async () => {
    expect(await swipeOverContent('gpu-touch-none', 'none')).toEqual({ cancelled: true, nextCancelled: false })
  })

  it('leaves the page its scroll along an axis the content allows', async () => {
    expect((await swipeOverContent('gpu-touch-pan-y', 'pan-y')).cancelled).toBe(false)
    expect((await swipeOverContent('gpu-touch-pan-x', 'pan-x')).cancelled).toBe(true)
    expect((await swipeOverContent('gpu-touch-auto', 'auto')).cancelled).toBe(false)
  })
})
