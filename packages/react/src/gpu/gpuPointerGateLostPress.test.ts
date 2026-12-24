// @vitest-environment happy-dom
import { ACTIVE_ATTR, HOVER_ATTR } from '@munari/core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { installPointerGate } from './gpuPointerGate'
import { makeTestSurface } from './gpuTestDoubles'
import { getOrCreateGpuHost } from './host'

afterEach(() => {
  vi.restoreAllMocks()
  document.body.replaceChildren()
})

describe('a /gpu press whose release never comes', () => {
  it.each(['the window losing focus', 'the page being hidden'])('cancels a held press on %s and frees the page beneath the canvas', (cause) => {
    const host = getOrCreateGpuHost(`gpu-pointer-gate-lost-press ${cause}`)
    host.viewport.proj.set([1 / 400, 0, 0, 0, 0, 1 / 300, 0, 0, 0, 0, -1, 0, 0, 0, 0, 1])
    const canvas = document.createElement('canvas')
    canvas.getBoundingClientRect = () => new DOMRect(0, 0, 800, 600)
    host.canvas = canvas
    const root = document.createElement('div')
    const button = document.createElement('button')
    button.getBoundingClientRect = root.getBoundingClientRect = () => new DOMRect(0, 0, 100, 100)
    root.append(button)
    document.body.append(canvas, root)
    vi.spyOn(document, 'elementFromPoint').mockReturnValue(canvas)
    const heard: string[] = []
    for (const type of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel', 'click']) {
      button.addEventListener(type, () => heard.push(type))
    }
    button.addEventListener('pointercancel', () => window.dispatchEvent(new Event('blur')))
    const unregister = host.registerSurface(makeTestSurface({ element: () => root }))
    const gate = installPointerGate(host, canvas, 'surfaces')
    const point = (type: string, buttons: number) => {
      const event = new PointerEvent(type, {
        bubbles: true, cancelable: true, pointerType: 'mouse', clientX: 400, clientY: 300, button: 0, buttons,
        pointerId: 1, isPrimary: true,
      })
      Object.defineProperty(event, 'isTrusted', { value: true })
      document.dispatchEvent(event)
    }

    try {
      point('pointerdown', 1)
      expect(heard).toEqual(['pointerdown'])
      expect(button.hasAttribute(ACTIVE_ATTR)).toBe(true)
      expect(canvas.style.pointerEvents).toBe('auto')

      if (cause === 'the window losing focus') window.dispatchEvent(new Event('blur'))
      else {
        vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
        document.dispatchEvent(new Event('visibilitychange'))
      }
      expect(heard).toEqual(['pointerdown', 'pointercancel'])
      expect(button.hasAttribute(ACTIVE_ATTR)).toBe(false)
      expect(button.hasAttribute(HOVER_ATTR)).toBe(false)
      expect(canvas.style.pointerEvents).toBe('none')

      point('pointerup', 0)
      expect(heard).toEqual(['pointerdown', 'pointercancel'])
    } finally {
      unregister()
      gate.dispose()
      host.canvas = null
    }
  })
})
