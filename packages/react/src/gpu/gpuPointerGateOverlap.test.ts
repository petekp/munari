// @vitest-environment happy-dom
import { HOVER_ATTR, setCaptureEngine } from '@munari/core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { installPointerGate } from './gpuPointerGate'
import { surfaceDrawOrderFor } from './gpuSurfaceHit'
import { boxAtStyleOffsets, makeTestSurface, nativeCapture, stubRenderer } from './gpuTestDoubles'
import { getOrCreateGpuHost } from './host'

afterEach(() => {
  setCaptureEngine(null)
  vi.restoreAllMocks()
  document.body.replaceChildren()
})

function overlappingButtons(id: string, coveredRoute: 'auto' | 'relay' = 'auto') {
  setCaptureEngine(nativeCapture)
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(boxAtStyleOffsets)
  const host = getOrCreateGpuHost(id)
  const { renderer } = stubRenderer()
  host.renderer = renderer
  host.viewport.width = 800
  host.viewport.height = 600
  host.viewport.proj.set([1 / 400, 0, 0, 0, 0, 1 / 300, 0, 0, 0, 0, -1, 0, 0, 0, 0, 1])
  const canvas = document.createElement('canvas')
  canvas.getBoundingClientRect = () => new DOMRect(0, 0, 800, 600)
  host.canvas = canvas
  document.body.append(canvas)

  const clicks: string[] = []
  const registerButton = (name: string, route: 'auto' | 'relay') => {
    const sourceHost = document.createElement('div')
    const root = document.createElement('div')
    const button = document.createElement('button')
    button.getBoundingClientRect = root.getBoundingClientRect = () => new DOMRect(0, 0, 100, 100)
    root.append(button)
    sourceHost.append(root)
    document.body.append(sourceHost)
    button.addEventListener('click', () => clicks.push(name))
    const unregister = host.registerSurface(makeTestSurface({
      id: name, sourceHost: () => sourceHost, element: () => root, pointerRoute: () => route,
    }))
    return { button, sourceHost, unregister }
  }

  const top = registerButton('top', 'auto')
  const covered = registerButton('covered', coveredRoute)
  const drawOrder = surfaceDrawOrderFor(renderer)
  const draw = (...backToFront: readonly ('covered' | 'top')[]) => {
    const pending = drawOrder.begin()
    for (const name of backToFront) pending.set(name, { depthTest: true, depthWrite: false })
    drawOrder.commit()
  }
  draw('covered', 'top')
  Object.assign(document, { elementsFromPoint: () => [covered.button, canvas, top.button] })
  const gate = installPointerGate(host, canvas, 'surfaces')
  const event = (type: string, buttons: number, pointerType: string, clientX = 400) => {
    const sample = new PointerEvent(type, {
      bubbles: true, cancelable: true, pointerType, clientX, clientY: 300, button: 0, buttons, pointerId: 1, isPrimary: true,
    })
    Object.defineProperty(sample, 'isTrusted', { value: true })
    return sample
  }
  const remove = () => {
    top.unregister()
    covered.unregister()
    gate.dispose()
    host.canvas = null
    host.renderer = null
    Reflect.deleteProperty(document, 'elementsFromPoint')
  }
  return { gate, canvas, top, covered, clicks, draw, event, remove }
}

describe('two overlapping /gpu Surfaces', () => {
  it('relays the first press aimed at a covered native host and keeps it through release', () => {
    const { gate, top, covered, clicks, event, remove } = overlappingButtons('gpu-pointer-gate-native-first-press')
    try {
      gate.syncHover()
      expect(top.sourceHost.style.transform).toContain('matrix3d(')
      expect(covered.sourceHost.style.transform).toContain('matrix3d(')
      expect(covered.button.dispatchEvent(event('pointerdown', 1, 'touch'))).toBe(false)
      gate.syncHover()
      expect(top.sourceHost.style.transform).toBe('')
      expect(covered.button.dispatchEvent(event('pointerup', 0, 'touch'))).toBe(false)
      expect(covered.button.dispatchEvent(event('click', 0, 'touch'))).toBe(false)
      expect(clicks).toEqual(['top'])
    } finally {
      remove()
    }
  })

  it.each(['auto', 'relay'] as const)('relays hover and presses to the front Surface where a covered one on the %s route stacks above its host', (coveredRoute) => {
    const { gate, canvas, top, covered, clicks, draw, event, remove } = overlappingButtons('gpu-pointer-gate-host-under-page', coveredRoute)
    const header = document.createElement('header')
    document.body.append(header)
    let above: Element[] = []
    let below = [covered.button, top.button]
    const stackAt = () => [...above, ...(canvas.style.pointerEvents === 'none' ? [] : [canvas]), ...below]
    const target = () => stackAt()[0] ?? canvas
    Object.assign(document, { elementsFromPoint: stackAt })
    vi.spyOn(document, 'elementFromPoint').mockImplementation(target)
    const isHovered = ({ button }: typeof top) => button.hasAttribute(HOVER_ATTR)
    const point = (element: Element, type: string, buttons: number, x?: number) => {
      element.dispatchEvent(event(type, buttons, 'mouse', x))
      gate.syncHover()
    }
    const entered = vi.fn()
    top.button.addEventListener('pointerenter', entered)
    const press = () => {
      point(target(), 'pointerdown', 1)
      point(target(), 'pointerup', 0)
      point(target(), 'click', 0)
    }
    const isLifted = () => top.sourceHost.style.transform.includes('matrix3d(')
    const leave = () => point(document.body, 'pointermove', 0, -10)
    try {
      draw('top', 'covered')
      gate.syncHover()
      point(target(), 'pointermove', 0)
      expect(isHovered(top)).toBe(false)
      draw('covered', 'top')
      gate.syncHover()
      expect(isHovered(top)).toBe(true)
      expect(isHovered(covered)).toBe(false)
      expect(target()).toBe(canvas)
      press()
      expect(clicks).toEqual(['top'])
      expect(isHovered(top)).toBe(true)
      expect(entered).toHaveBeenCalledTimes(1)
      leave()
      expect(isHovered(top)).toBe(false)
      expect(isLifted()).toBe(true)
      point(target(), 'pointermove', 0)
      expect(isHovered(top)).toBe(true)
      leave()
      press()
      expect(clicks).toEqual(['top', 'top'])
      expect(entered).toHaveBeenCalledTimes(3)
      leave()
      above = [header]
      point(target(), 'pointermove', 0)
      expect(isLifted()).toBe(true)
      above = []
      point(target(), 'pointermove', 0)
      expect(isLifted()).toBe(false)
      document.body.dispatchEvent(event('pointermove', 0, 'mouse', -10))
      expect(isLifted()).toBe(true)
      below = [top.button, covered.button]
      point(target(), 'pointermove', 0)
      expect(target()).toBe(top.button)
      expect(isLifted()).toBe(true)
    } finally {
      remove()
    }
  })
})
