// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { installPageInk, type PageInk } from './pageInk.ts'

function ink(): PageInk {
  installPageInk()
  const installed = window.__handoffPageInk
  if (!installed) throw new Error('installPageInk set no page global')
  return installed
}

describe('inkReach', () => {
  afterEach(() => document.body.replaceChildren())

  it('reaches three standard deviations of a blurred shadow, 1.5 times its blur radius', () => {
    const card = document.createElement('div')
    card.style.boxShadow = '4px 2px 20px 3px rgb(0, 0, 0)'
    document.body.append(card)
    expect(ink().inkReach(card)).toBe(4 + 1.5 * 20 + 3)
  })
})

describe('afterCaret', () => {
  beforeEach(() => {
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue(DOMRect.fromRect({ x: 10, y: 10, width: 100, height: 20 }))
  })
  afterEach(() => {
    vi.restoreAllMocks()
    document.body.replaceChildren()
  })

  function form() {
    const root = document.createElement('form')
    root.style.isolation = 'isolate'
    const field = document.createElement('input')
    const line = document.createElement('p')
    const parked = document.createElement('div')
    parked.setAttribute('data-munari-parked', '')
    parked.append(document.createElement('span'))
    root.append(field, line, parked)
    document.body.append(root)
    return { field, parked }
  }

  it('leaves out a parked snapDOM host after the focused field', () => {
    const { field } = form()
    field.focus()
    expect(ink().afterCaret(() => false)).toHaveLength(1)
  })

  it('records no boxes for a field inside a parked host', () => {
    const { parked } = form()
    const inside = document.createElement('input')
    parked.append(inside)
    inside.focus()
    expect(ink().afterCaret(() => false)).toEqual([])
  })
})
