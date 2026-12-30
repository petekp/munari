// @vitest-environment happy-dom
import { ACTIVE_ATTR, HOVER_ATTR } from '@munari/core'
import { act, createElement, Fragment, useLayoutEffect } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { canvasTakesPointer } from '../primitives/hitAreaTestReading'
import { installPointerGate } from './gpuPointerGate'
import { makeTestSurface, stubView, trusted } from './gpuTestDoubles'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

afterEach(() => {
  vi.restoreAllMocks()
  document.body.replaceChildren()
})

function sceneBeside(id: string, content: HTMLElement) {
  const { host, canvas } = stubView(id)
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

function point(type: string, buttons: number, { target = document, ...init }: PointerEventInit & { target?: EventTarget } = {}) {
  target.dispatchEvent(trusted(new PointerEvent(type, {
    bubbles: true, cancelable: true, pointerType: 'mouse', clientX: 400, clientY: 300, button: 0, buttons,
    pointerId: 1, isPrimary: true, ...init,
  })))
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
      expect(canvasTakesPointer(canvas)).toBe(true)

      if (cause === 'the window losing focus') window.dispatchEvent(new Event('blur'))
      else {
        vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
        document.dispatchEvent(new Event('visibilitychange'))
      }
      expect(heard).toEqual(['pointerdown', 'pointercancel'])
      expect(button.hasAttribute(ACTIVE_ATTR)).toBe(false)
      expect(button.hasAttribute(HOVER_ATTR)).toBe(false)
      expect(canvasTakesPointer(canvas)).toBe(false)

      point('pointerup', 0)
      expect(heard).toEqual(['pointerdown', 'pointercancel'])
    } finally {
      gate.dispose()
      release()
    }
  })

  it('clicks when Safari sends a move with no button held before the release', () => {
    const { host, canvas, button, release } = sceneBeside('gpu-pointer-gate-lost-press fast', document.createElement('div'))
    const heard: string[] = []
    for (const type of ['pointerdown', 'pointerup', 'pointercancel', 'click']) button.addEventListener(type, () => heard.push(type))
    const gate = installPointerGate(host, canvas, 'surfaces')

    try {
      point('pointerdown', 1)
      point('pointermove', 0, { button: -1 })
      point('pointerup', 0)
      expect(heard).toEqual(['pointerdown', 'pointerup', 'click'])
    } finally {
      gate.dispose()
      release()
    }
  })

  it.each([
    { name: 'ends a press whose release the context menu took', isPrevented: false, isReleased: false, expected: ['pointerdown', 'pointercancel'], takesPointer: false },
    { name: 'keeps a right-button drag when the page prevents the context menu', isPrevented: true, isReleased: true, expected: ['pointerdown', 'pointermove', 'pointerup'], takesPointer: true },
    { name: 'gives the content its release when no context menu took it', isPrevented: false, isReleased: true, expected: ['pointerdown', 'pointermove', 'pointerup'], takesPointer: true },
  ])('$name', ({ name, isPrevented, isReleased, expected, takesPointer }) => {
    const { host, canvas, button, release } = sceneBeside(`gpu-pointer-gate-lost-press ${name}`, document.createElement('div'))
    const heard: string[] = []
    for (const type of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel']) button.addEventListener(type, ({ target }) => { if (target === button && heard.at(-1) !== type) heard.push(type) })
    canvas.addEventListener('contextmenu', (event) => { if (isPrevented) event.preventDefault() })
    const gate = installPointerGate(host, canvas, 'surfaces')

    try {
      point('pointerdown', 2, { button: 2 })
      canvas.dispatchEvent(trusted(new PointerEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, buttons: 2 })))
      if (isReleased) point('pointermove', 2, { button: -1 })
      else point('pointermove', 0, { button: -1, clientX: 900 })
      expect(canvasTakesPointer(canvas)).toBe(takesPointer)
      if (isReleased) point('pointerup', 0, { button: 2 })
      expect(heard.slice(0, expected.length)).toEqual(expected)
    } finally {
      gate.dispose()
      release()
    }
  })

  it.each([['slow', 1], ['fast', 0]])('hears a %s press after a list on the page has closed, though Safari sends no pointerdown', (_, buttons) => {
    const { host, canvas, button, release } = sceneBeside(`gpu-pointer-gate-lost-press list ${buttons}`, document.createElement('div'))
    const heard: string[] = []
    for (const type of ['pointerout', 'pointerdown', 'pointerup', 'pointercancel', 'click']) button.addEventListener(type, () => heard.push(type))
    const gate = installPointerGate(host, canvas, 'surfaces')

    try {
      point('pointerdown', 1, { target: window })
      point('pointermove', 0, { target: canvas, button: -1 })
      point('pointermove', buttons, { target: canvas })
      point('pointerup', 0, { target: canvas })
      expect(heard).toEqual(['pointerdown', 'pointerup', 'click'])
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

describe('the click of a /gpu press', () => {
  it('stays off the page after a long press, and the next click at that place reaches it', () => {
    const { host, canvas, button, release } = sceneBeside('gpu-pointer-gate-click', document.createElement('div'))
    const page = document.createElement('button')
    document.body.append(page)
    const clicked: string[] = []
    button.addEventListener('click', () => clicked.push('content'))
    page.addEventListener('click', ({ detail }) => clicked.push(detail === 0 ? 'page, by key' : 'page, by hand'))
    const now = vi.spyOn(performance, 'now')
    const gate = installPointerGate(host, canvas, 'surfaces')

    try {
      point('pointerdown', 1, { target: page })
      now.mockReturnValue(performance.now() + 5000)
      point('pointerup', 0, { target: page })
      point('click', 0, { target: page, detail: 0 })
      point('click', 0, { target: page, detail: 1 })
      expect(clicked).toEqual(['content', 'page, by key'])

      point('pointerdown', 1, { target: page })
      point('pointercancel', 0, { target: page })
      vi.spyOn(document, 'elementFromPoint').mockReturnValue(page)
      point('pointerdown', 1, { target: page })
      point('pointerup', 0, { target: page })
      point('click', 0, { target: page, detail: 1 })
      expect(clicked).toEqual(['content', 'page, by key', 'page, by hand'])
    } finally {
      gate.dispose()
      release()
    }
  })
})
