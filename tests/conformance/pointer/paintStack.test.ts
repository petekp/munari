// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest'
import { deepestElementAt, PARKED_HOST_ATTRIBUTE } from '@munari/core'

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
  const buttonAt = { x: rootLeft() + 60 * dockScale, y: 30 + 40 * dockScale }
  const probes: { x: number; y: number; left: string }[] = []
  hitTest.elementsFromPoint = (x: number, y: number) => {
    probes.push({ x, y, left: host.style.left })
    const standingButtonX = 40 + 60 * dockScale
    return x === standingButtonX && y === buttonAt.y ? [button, root, document.body] : [document.body]
  }
  return { host, root, button, buttonAt, probes }
}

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
})
