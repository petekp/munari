// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest'
import { deepestElementAt, forwardPointer, PARKED_HOST_ATTRIBUTE, type ForwardPointerSample } from '@munari/core'

const hitTest: Partial<Document> = document

afterEach(() => {
  delete hitTest.elementsFromPoint
  document.body.replaceChildren()
})

function parkedUnderDock(dockScale: number) {
  const host = document.createElement('div')
  host.setAttribute(PARKED_HOST_ATTRIBUTE, '')
  host.style.left = '-100000px'
  const root = document.createElement('div')
  const button = document.createElement('button')
  root.append(button)
  host.append(root)
  document.body.append(host)
  const rootLeft = () => 40 + dockScale * Number.parseFloat(host.style.left)
  root.getBoundingClientRect = () => new DOMRect(rootLeft(), 30, 150 * dockScale, 100 * dockScale)
  button.getBoundingClientRect = () => new DOMRect(rootLeft() + 20 * dockScale, 40, 100 * dockScale, 40 * dockScale)
  const buttonAt = { x: rootLeft() + 60 * dockScale, y: 30 + 40 * dockScale }
  const probes: { x: number; y: number; left: string }[] = []
  hitTest.elementsFromPoint = (x: number, y: number) => {
    probes.push({ x, y, left: host.style.left })
    const standingButtonX = 40 + 60 * dockScale
    return x === standingButtonX && y === buttonAt.y ? [button, root, document.body] : [document.body]
  }
  return { host, root, button, buttonAt, probes }
}

const sampleOf = (buttons: number): ForwardPointerSample => ({
  pointerId: 1,
  pointerType: 'mouse',
  button: 0,
  buttons,
  pressure: buttons ? 0.5 : 0,
  width: 1,
  height: 1,
  tiltX: 0,
  tiltY: 0,
  twist: 0,
  isPrimary: true,
  altKey: false,
  ctrlKey: false,
  metaKey: false,
  shiftKey: false,
})

describe('the paint stack of a parked root', () => {
  it.each([1, 0.5, 2])('hit-tests where the root moved to when its dock is scaled by %s', (dockScale) => {
    const { host, root, button, buttonAt, probes } = parkedUnderDock(dockScale)
    expect(deepestElementAt(root, buttonAt.x, buttonAt.y)).toBe(button)
    expect(probes).toEqual([{ x: 40 + 60 * dockScale, y: buttonAt.y, left: '0px' }])
    expect(host.style.left).toBe('-100000px')
  })

  it('parks the host again when the hit test throws', () => {
    const { host, root, buttonAt } = parkedUnderDock(1)
    hitTest.elementsFromPoint = () => {
      throw new Error('no hit test')
    }
    expect(() => deepestElementAt(root, buttonAt.x, buttonAt.y)).toThrow('no hit test')
    expect(host.style.left).toBe('-100000px')
  })

  it('leaves empty left untouched on a turned host', () => {
    const turned = document.createElement('div')
    turned.setAttribute(PARKED_HOST_ATTRIBUTE, '')
    turned.style.backfaceVisibility = 'hidden'
    const inner = document.createElement('div')
    turned.append(inner)
    document.body.append(turned)
    const seen: string[] = []
    hitTest.elementsFromPoint = () => {
      seen.push(`${turned.style.left}|${turned.style.backfaceVisibility}`)
      return [inner]
    }
    expect(deepestElementAt(inner, 10, 10)).toBe(inner)
    expect(seen).toEqual(['|visible'])
    expect(turned.style.left).toBe('')
    expect(turned.style.backfaceVisibility).toBe('hidden')
  })

  it('keeps the parked host shut during forwarded handlers so clientX matches target rects after return', () => {
    const { host, root, button, probes } = parkedUnderDock(1)
    const seen: { type: string; left: string; inHandler: number; after?: number }[] = []
    for (const type of ['pointerdown', 'pointermove', 'pointerup'] as const) {
      button.addEventListener(type, (e) => {
        seen.push({ type, left: host.style.left, inHandler: e.clientX - button.getBoundingClientRect().left })
      })
    }

    const downX = 40 - 100000 + 60
    forwardPointer(root, 60 / 150, 1 - 40 / 100, 'down', sampleOf(1))
    const downAfter = downX - button.getBoundingClientRect().left

    forwardPointer(root, 60 / 150, 1 - 40 / 100, 'move', sampleOf(1))
    const moveAfter = downX - button.getBoundingClientRect().left

    forwardPointer(root, 60 / 150, 1 - 40 / 100, 'up', sampleOf(0))
    const upAfter = downX - button.getBoundingClientRect().left

    const afters = [downAfter, moveAfter, upAfter]
    expect(seen.map(({ type, left, inHandler }, i) => ({ type, left, delta: inHandler - (afters[i] ?? 0) }))).toEqual([
      { type: 'pointerdown', left: '-100000px', delta: 0 },
      { type: 'pointermove', left: '-100000px', delta: 0 },
      { type: 'pointerup', left: '-100000px', delta: 0 },
    ])
    expect(probes.every((p) => p.left === '0px')).toBe(true)
    expect(probes).toHaveLength(3)
    expect(host.style.left).toBe('-100000px')
  })

  it('updates the returned cursor when a control changes cursor on press and release', () => {
    const { host, root, button, probes } = parkedUnderDock(1)
    button.style.cursor = 'grab'
    button.addEventListener('pointerdown', () => {
      button.style.cursor = 'grabbing'
    })
    button.addEventListener('pointerup', () => {
      button.style.cursor = 'grab'
    })

    const hover = forwardPointer(root, 60 / 150, 1 - 40 / 100, 'move', sampleOf(0))
    expect(hover?.cursor).toBe('grab')

    const down = forwardPointer(root, 60 / 150, 1 - 40 / 100, 'down', sampleOf(1))
    expect(down?.cursor).toBe('grabbing')
    expect(host.style.left).toBe('-100000px')

    const drag = forwardPointer(root, 60 / 150, 1 - 40 / 100, 'move', sampleOf(1))
    expect(drag?.cursor).toBe('grabbing')
    expect(host.style.left).toBe('-100000px')

    const up = forwardPointer(root, 60 / 150, 1 - 40 / 100, 'up', sampleOf(0))
    expect(up?.cursor).toBe('grab')
    expect(probes).toHaveLength(4)
  })
})
