// @vitest-environment happy-dom
import { HOVER_ATTR } from '@munari/core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { installPointerGate } from './gpuPointerGate'
import { makeTestSurface, stubView, trusted } from './gpuTestDoubles'

const SURFACE_CENTRE = { clientX: 400, clientY: 300 }

function pressedSurface(id: string, pointerType: string) {
  const { host, canvas } = stubView(id)
  host.viewport.invViewProj.set([400, 0, 0, 0, 0, 300, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1])
  const content = document.createElement('div')
  const button = document.createElement('button')
  button.getBoundingClientRect = content.getBoundingClientRect = () => new DOMRect(0, 0, 100, 100)
  content.append(button)
  document.body.append(canvas, content)
  vi.spyOn(document, 'elementFromPoint').mockReturnValue(canvas)
  const unregister = host.registerSurface(makeTestSurface({ element: () => content }))
  const gate = installPointerGate(host, canvas, 'surfaces')
  const heard: { type: string; x: number }[] = []
  for (const type of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel', 'click']) {
    button.addEventListener(type, (event) => {
      if (event instanceof MouseEvent) heard.push({ type, x: Math.round(event.clientX) })
    })
  }
  const send = (type: string, buttons: number, at = SURFACE_CENTRE) => {
    document.dispatchEvent(trusted(new PointerEvent(type, {
      bubbles: true, cancelable: true, pointerType, pointerId: 1, isPrimary: true, button: 0, buttons, ...at,
    })))
  }
  send('pointerdown', 1)
  return {
    button, canvas, heard, send,
    release() {
      gate.dispose()
      unregister()
      host.canvas = null
    },
  }
}

afterEach(() => {
  vi.restoreAllMocks()
  document.body.replaceChildren()
})

describe('a press held on a /gpu Surface', () => {
  it.each(['mouse', 'touch'])('follows a %s past the Surface and the canvas, and its release there clicks nothing', (pointerType) => {
    const { button, heard, send, release } = pressedSurface(`gpu-drag ${pointerType}`, pointerType)
    try {
      heard.length = 0
      send('pointermove', 1, { clientX: 500, clientY: 300 })
      send('pointermove', 1, { clientX: 900, clientY: 300 })
      send('pointerup', 0, { clientX: 900, clientY: 300 })
      expect(heard).toEqual([
        { type: 'pointermove', x: 150 },
        { type: 'pointermove', x: 550 },
        { type: 'pointerup', x: 550 },
      ])
      expect(button.hasAttribute(HOVER_ATTR)).toBe(false)
    } finally {
      release()
    }
  })

  it('leaves no hover and sends no move after the browser cancels a touch', () => {
    const { button, heard, send, release } = pressedSurface('gpu-drag cancelled', 'touch')
    try {
      heard.length = 0
      send('pointercancel', 0)
      expect(heard.map(({ type }) => type)).toEqual(['pointercancel'])
      expect(button.hasAttribute(HOVER_ATTR)).toBe(false)
    } finally {
      release()
    }
  })

  it('hit-tests the parked host once per drag move and skips raycasting other Surfaces while claimed', () => {
    const { host, canvas } = stubView('gpu-drag single-hit')
    host.viewport.invViewProj.set([400, 0, 0, 0, 0, 300, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1])
    const content = document.createElement('div')
    const button = document.createElement('button')
    button.style.cursor = 'pointer'
    button.getBoundingClientRect = content.getBoundingClientRect = () => new DOMRect(0, 0, 100, 100)
    content.append(button)
    document.body.append(canvas, content)
    vi.spyOn(document, 'elementFromPoint').mockReturnValue(canvas)
    const docWithStack: Partial<Document> = document
    let stackCalls = 0
    docWithStack.elementsFromPoint = () => {
      stackCalls++
      return [button, content, document.body]
    }
    const otherGeometry = vi.fn(() => null)
    const unregisterMain = host.registerSurface(makeTestSurface({ id: 'main', element: () => content }))
    const unregisterOther = host.registerSurface(makeTestSurface({ id: 'other', element: () => document.createElement('div'), geometry: otherGeometry }))
    const gate = installPointerGate(host, canvas, 'surfaces')
    const send = (type: string, buttons: number, at = SURFACE_CENTRE) => {
      document.dispatchEvent(trusted(new PointerEvent(type, {
        bubbles: true, cancelable: true, pointerType: 'mouse', pointerId: 1, isPrimary: true, button: 0, buttons, ...at,
      })))
    }
    try {
      send('pointerdown', 1)
      expect(canvas.style.cursor).toBe('pointer')
      stackCalls = 0
      otherGeometry.mockClear()
      send('pointermove', 1, { clientX: 410, clientY: 300 })
      expect(stackCalls).toBe(1)
      expect(otherGeometry).not.toHaveBeenCalled()
      expect(canvas.style.cursor).toBe('pointer')
    } finally {
      delete docWithStack.elementsFromPoint
      gate.dispose()
      unregisterMain()
      unregisterOther()
      host.canvas = null
    }
  })
})

describe('the cursor of a /gpu canvas', () => {
  it('follows what the content sets while it hears the same event', () => {
    const { button, canvas, send, release } = pressedSurface('gpu-drag cursor', 'mouse')
    button.addEventListener('pointerenter', () => { button.style.cursor = 'grab' })
    button.addEventListener('pointerdown', () => { button.style.cursor = 'grabbing' })
    button.addEventListener('pointermove', (event) => {
      if (event.buttons) button.style.cursor = event.clientX > 50 ? 'e-resize' : 'w-resize'
    })
    button.addEventListener('pointerup', () => { button.style.cursor = 'pointer' })
    const shown: string[] = []
    const show = (type: string, buttons: number, clientX = 400) => {
      send(type, buttons, { clientX, clientY: 300 })
      shown.push(canvas.style.cursor)
    }
    try {
      send('pointerup', 0)
      send('pointermove', 0, { clientX: 900, clientY: 300 })
      show('pointermove', 0)
      show('pointerdown', 1)
      show('pointermove', 1, 410)
      show('pointermove', 1, 390)
      show('pointerup', 0)
      expect(shown).toEqual(['grab', 'grabbing', 'e-resize', 'w-resize', 'pointer'])
    } finally {
      release()
    }
  })
})
