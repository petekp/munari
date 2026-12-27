// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { installPointerGate } from './gpuPointerGate'
import { makeTestSurface, stubView, trusted } from './gpuTestDoubles'

afterEach(() => {
  vi.restoreAllMocks()
  document.body.replaceChildren()
})

function mountCard(id: string) {
  const { host, canvas } = stubView(id)
  const content = document.createElement('div')
  const row = document.createElement('div')
  row.getBoundingClientRect = content.getBoundingClientRect = () => new DOMRect(0, 0, 100, 100)
  content.append(row)
  document.body.append(canvas, content)
  vi.spyOn(document, 'elementFromPoint').mockReturnValue(canvas)
  const unregister = host.registerSurface(makeTestSurface({ element: () => content }))
  const gate = installPointerGate(host, canvas, 'surfaces')
  return {
    canvas, row,
    release() {
      gate.dispose()
      unregister()
      host.canvas = null
    },
  }
}

function moveMouse(x: number, y: number) {
  document.dispatchEvent(trusted(new PointerEvent('pointermove', {
    bubbles: true, cancelable: true, pointerType: 'mouse', clientX: x, clientY: y, pointerId: 1, isPrimary: true,
  })))
}

function turnWheel(target: EventTarget, deltaY: number) {
  const wheel = trusted(new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY }))
  Object.defineProperties(wheel, { clientX: { value: 400 }, clientY: { value: 300 }, buttons: { value: 0 } })
  target.dispatchEvent(wheel)
  return wheel
}

function makeScroll(el: HTMLElement) {
  el.style.overflowY = 'auto'
  Object.defineProperties(el, {
    scrollTop: { value: 0, writable: true },
    scrollHeight: { value: 400 },
    clientHeight: { value: 100 },
  })
}

describe('a wheel over /gpu content', () => {
  it('reaches content that does not scroll once, and stays with the page', () => {
    const { canvas, row, release } = mountCard('gpu-wheel-once')
    const heard: number[] = []
    row.addEventListener('wheel', (event) => heard.push(event.deltaY))
    try {
      moveMouse(400, 300)
      expect(turnWheel(canvas, 40).defaultPrevented).toBe(false)
      expect(heard).toEqual([40])
    } finally {
      release()
    }
  })

  it('finds a list under a mouse that has not moved, and scrolls it from the next gesture', () => {
    const { canvas, row, release } = mountCard('gpu-wheel-still-mouse')
    makeScroll(row)
    try {
      expect(turnWheel(document.body, 40).defaultPrevented).toBe(false)
      expect(row.scrollTop).toBe(0)
      expect(turnWheel(canvas, 40).defaultPrevented).toBe(true)
      expect(row.scrollTop).toBe(40)
    } finally {
      release()
    }
  })
})
