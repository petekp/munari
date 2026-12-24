// @vitest-environment happy-dom
import { ACTIVE_ATTR, HOVER_ATTR } from '@munari/core'
import { act, createElement, Fragment, useLayoutEffect } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { installPointerGate } from './gpuPointerGate'
import { makeTestSurface } from './gpuTestDoubles'
import { getOrCreateGpuHost } from './host'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

afterEach(() => {
  vi.restoreAllMocks()
  document.body.replaceChildren()
})

function sceneBeside(id: string, content: HTMLElement) {
  const host = getOrCreateGpuHost(id)
  host.viewport.proj.set([1 / 400, 0, 0, 0, 0, 1 / 300, 0, 0, 0, 0, -1, 0, 0, 0, 0, 1])
  const canvas = document.createElement('canvas')
  canvas.getBoundingClientRect = () => new DOMRect(0, 0, 800, 600)
  host.canvas = canvas
  const button = document.createElement('button')
  button.getBoundingClientRect = content.getBoundingClientRect = () => new DOMRect(0, 0, 100, 100)
  content.append(button)
  document.body.append(canvas, content)
  vi.spyOn(document, 'elementFromPoint').mockReturnValue(canvas)
  const unregister = host.registerSurface(makeTestSurface({ element: () => content }))
  return {
    host, canvas, button,
    release() {
      unregister()
      host.canvas = null
    },
  }
}

function point(type: string, buttons: number) {
  const event = new PointerEvent(type, {
    bubbles: true, cancelable: true, pointerType: 'mouse', clientX: 400, clientY: 300, button: 0, buttons,
    pointerId: 1, isPrimary: true,
  })
  Object.defineProperty(event, 'isTrusted', { value: true })
  document.dispatchEvent(event)
}

describe('a /gpu press whose release never comes', () => {
  it.each(['the window losing focus', 'the page being hidden'])('cancels a held press on %s and frees the page beneath the canvas', (cause) => {
    const { host, canvas, button, release } = sceneBeside(`gpu-pointer-gate-lost-press ${cause}`, document.createElement('div'))
    const heard: string[] = []
    for (const type of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel', 'click']) {
      button.addEventListener(type, () => heard.push(type))
    }
    button.addEventListener('pointercancel', () => window.dispatchEvent(new Event('blur')))
    const gate = installPointerGate(host, canvas, 'surfaces')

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
      gate.dispose()
      release()
    }
  })

  it('sends React content one pointercancel when the canvas unmounts during a press', async () => {
    const heard: string[] = []
    const container = document.createElement('div')
    const root = createRoot(container)
    const Canvas = ({ install }: { install: () => () => void }) => {
      useLayoutEffect(install, [install])
      return null
    }
    const render = (install: (() => () => void) | null) => act(async () => root.render(createElement(Fragment, null,
      createElement('div', { onPointerDown: () => heard.push('pointerdown'), onPointerCancel: () => heard.push('pointercancel') }),
      install && createElement(Canvas, { install }),
    )))
    await render(null)
    const content = container.firstElementChild
    if (!(content instanceof HTMLElement)) throw new Error('React rendered no content')
    document.body.append(container)
    const { host, canvas, release } = sceneBeside('gpu-pointer-gate-lost-press unmount', content)
    container.append(content)

    try {
      await render(() => installPointerGate(host, canvas, 'surfaces').dispose)
      point('pointerdown', 1)
      expect(heard).toEqual(['pointerdown'])
      await render(null)
      expect(heard).toEqual(['pointerdown', 'pointercancel'])
      point('pointerup', 0)
      expect(heard).toEqual(['pointerdown', 'pointercancel'])
    } finally {
      release()
      await act(async () => root.unmount())
    }
  })
})
