// @vitest-environment happy-dom
//
// Surface chrome: the parser, the resolver, and the walk.
//
// The parser fixtures are real computed-style strings, captured from Chrome
// on 2026-08-02. Computed box-shadow serializes
// color-FIRST with commas inside the function, which is exactly the form a
// naive comma-split shreds. Layout-dependent radii resolution is tested
// through the pure `resolveRadii` (happy-dom has no layout engine); the walk
// is tested for chain-following and branch-stopping, with the shadow read
// from inline styles.
import { describe, expect, it, vi } from 'vitest'
import {
  chromeEquals,
  measureSurfaceChrome,
  parseBoxShadow,
  resolveRadii,
  surfaceRadiusSd,
  warnOutlineOutside,
} from '@munari/core'

describe('parseBoxShadow', () => {
  it('parses the computed form: color-first, two layers, negative spread', () => {
    const layers = parseBoxShadow(
      'rgba(22, 21, 15, 0.04) 0px 1px 0px 0px, rgba(22, 21, 15, 0.3) 0px 6px 18px -12px',
    )
    expect(layers).toHaveLength(2)
    expect(layers[0]).toEqual({
      x: 0,
      y: 1,
      blur: 0,
      spread: 0,
      color: [22 / 255, 21 / 255, 15 / 255, 0.04],
    })
    expect(layers[1]!.blur).toBe(18)
    expect(layers[1]!.spread).toBe(-12)
    expect(layers[1]!.color[3]).toBeCloseTo(0.3)
  })

  it('parses authored form with color last and defaults', () => {
    const layers = parseBoxShadow('0 2px 8px #00000040')
    expect(layers).toHaveLength(1)
    expect(layers[0]!.x).toBe(0)
    expect(layers[0]!.y).toBe(2)
    expect(layers[0]!.blur).toBe(8)
    expect(layers[0]!.spread).toBe(0)
    expect(layers[0]!.color[0]).toBe(0)
    expect(layers[0]!.color[3]).toBeCloseTo(0x40 / 255)
  })

  it('drops inset layers — they are painted inside the box and already in the texture', () => {
    const layers = parseBoxShadow(
      'inset 0px 2px 4px rgba(0, 0, 0, 0.5), rgba(0, 0, 0, 0.2) 0px 4px 12px 0px',
    )
    expect(layers).toHaveLength(1)
    expect(layers[0]!.y).toBe(4)
  })

  it('returns [] for none and empty', () => {
    expect(parseBoxShadow('none')).toEqual([])
    expect(parseBoxShadow('')).toEqual([])
  })

  it('missing color means currentColor — falls back to opaque black ink', () => {
    const layers = parseBoxShadow('1px 2px 3px')
    expect(layers).toHaveLength(1)
    expect(layers[0]!.color).toEqual([0, 0, 0, 1])
  })
})

describe('resolveRadii', () => {
  it('resolves px values straight through', () => {
    expect(resolveRadii(['14px', '14px', '14px', '14px'], 560, 170)).toEqual([14, 14, 14, 14])
  })

  it('resolves % against the shorter side', () => {
    const [tl] = resolveRadii(['50%', '0px', '0px', '0px'], 200, 100)
    expect(tl).toBe(50)
  })

  it('takes the x component of an elliptical corner', () => {
    const [tl] = resolveRadii(['24px 12px', '0px', '0px', '0px'], 200, 100)
    expect(tl).toBe(24)
  })

  it('applies the CSS overlap reduction uniformly', () => {
    // Two 80px radii on a 100px edge: scale everything by 100/160.
    const r = resolveRadii(['80px', '80px', '0px', '0px'], 100, 300)
    expect(r[0]).toBeCloseTo(50)
    expect(r[1]).toBeCloseTo(50)
  })

  it('yields zeros for a box with no layout', () => {
    expect(resolveRadii(['14px', '14px', '14px', '14px'], 0, 0)).toEqual([0, 0, 0, 0])
  })
})

describe('surfaceRadiusSd', () => {
  const radii: [number, number, number, number] = [14, 14, 14, 14]

  it('is negative inside, positive outside the corner arc', () => {
    // v = 1 is content TOP (flipY). Dead center: deep inside.
    expect(surfaceRadiusSd(0.5, 0.5, 560, 170, radii)).toBeLessThan(0)
    // The exact texture corner (u=0, v=1 → top-left): outside the 14px arc
    // by 14·(√2−1) ≈ 5.8px.
    expect(surfaceRadiusSd(0, 1, 560, 170, radii)).toBeCloseTo(14 * (Math.SQRT2 - 1), 3)
    // Edge midpoints sit ON the boundary.
    expect(surfaceRadiusSd(0.5, 1, 560, 170, radii)).toBeCloseTo(0, 6)
    expect(surfaceRadiusSd(0, 0.5, 560, 170, radii)).toBeCloseTo(0, 6)
  })

  it('respects per-corner asymmetry in flipY orientation', () => {
    const lop: [number, number, number, number] = [40, 0, 0, 0]
    // Top-left corner point: 40px arc pushes it well outside…
    expect(surfaceRadiusSd(0, 1, 200, 200, lop)).toBeGreaterThan(10)
    // …while the square top-right corner point is exactly on the boundary.
    expect(surfaceRadiusSd(1, 1, 200, 200, lop)).toBeCloseTo(0, 6)
  })
})

describe('measureSurfaceChrome', () => {
  it('walks a single-child chain to the element that owns the shadow', () => {
    const root = document.createElement('div')
    const host = document.createElement('div')
    const surface = document.createElement('div')
    surface.style.boxShadow = 'rgba(22, 21, 15, 0.3) 0px 6px 18px -12px'
    host.appendChild(surface)
    root.appendChild(host)
    document.body.appendChild(root)
    const chrome = measureSurfaceChrome(root)
    expect(chrome.shadow).toHaveLength(1)
    expect(chrome.shadow[0]!.blur).toBe(18)
    expect(chrome.outset).toBe(1.5 * 18 - 12 + 6)
    root.remove()
  })

  it('counts the backgrounds over the outer shadow: the casting element and those inside it', () => {
    const root = document.createElement('div')
    const card = document.createElement('div')
    const body = document.createElement('div')
    root.style.backgroundColor = 'rgba(255, 255, 255, 0.5)'
    card.style.boxShadow = 'rgba(0, 0, 0, 0.5) 0px 2px 4px 0px'
    card.style.backgroundColor = 'rgba(0, 0, 0, 0.5)'
    body.style.backgroundColor = 'rgba(255, 0, 0, 0.5)'
    card.appendChild(body)
    root.appendChild(card)
    document.body.appendChild(root)
    for (const el of [root, card, body]) {
      Object.defineProperty(el, 'offsetWidth', { value: 300 })
      Object.defineProperty(el, 'offsetHeight', { value: 200 })
    }
    expect(measureSurfaceChrome(root).boxAlpha).toBeCloseTo(0.75)
    body.style.backgroundColor = 'transparent'
    expect(measureSurfaceChrome(root).boxAlpha).toBeCloseTo(0.5)
    root.remove()
  })

  it('takes no chrome from a descendant smaller than the root', () => {
    const root = document.createElement('div')
    const form = document.createElement('div')
    form.style.borderRadius = '12px'
    form.style.boxShadow = 'rgba(0, 0, 0, 0.5) 0px 2px 4px 0px'
    root.appendChild(form)
    document.body.appendChild(root)
    Object.defineProperty(root, 'offsetWidth', { value: 760 })
    Object.defineProperty(root, 'offsetHeight', { value: 183 })
    Object.defineProperty(form, 'offsetWidth', { value: 340, configurable: true })
    Object.defineProperty(form, 'offsetHeight', { value: 183 })
    expect(measureSurfaceChrome(root)).toEqual({ radii: [0, 0, 0, 0], shadow: [], outlines: [], outset: 0, boxAlpha: 0, cornersCarried: false })
    Object.defineProperty(form, 'offsetWidth', { value: 760 })
    expect(measureSurfaceChrome(root)).toMatchObject({ radii: [12, 12, 12, 12], outset: 1.5 * 4 + 2 })
    root.remove()
  })

  it('carries the corners until an element above the rounded one paints inside the box', () => {
    const root = document.createElement('div')
    const form = document.createElement('div')
    form.style.borderRadius = '6px'
    form.style.backgroundColor = 'rgb(255, 255, 255)'
    form.style.border = '1px solid rgb(0, 0, 0)'
    root.appendChild(form)
    document.body.appendChild(root)
    for (const element of [root, form]) {
      Object.defineProperty(element, 'offsetWidth', { value: 340 })
      Object.defineProperty(element, 'offsetHeight', { value: 183 })
    }
    const carried = () => measureSurfaceChrome(root).cornersCarried
    expect(carried()).toBe(true)
    root.style.backgroundColor = 'rgba(255, 255, 255, 0)'
    expect(carried()).toBe(true)
    root.style.backgroundColor = 'rgb(255, 255, 255)'
    expect(carried()).toBe(false)
    root.style.backgroundColor = ''
    root.style.border = '1px solid rgb(0, 0, 0)'
    expect(carried()).toBe(false)
    root.style.borderColor = 'rgba(0, 0, 0, 0)'
    expect(carried()).toBe(true)
    root.style.border = ''
    root.style.boxShadow = 'rgb(0, 0, 0) 0px 0px 0px 1px inset'
    expect(carried()).toBe(false)
    root.style.borderRadius = '6px'
    expect(carried()).toBe(true)
    root.remove()
  })

  it('stops at a branching level — a composite root has no single chrome', () => {
    const root = document.createElement('div')
    for (let i = 0; i < 2; i++) {
      const child = document.createElement('div')
      child.style.boxShadow = 'rgba(0, 0, 0, 0.5) 0px 2px 4px 0px'
      root.appendChild(child)
    }
    document.body.appendChild(root)
    const chrome = measureSurfaceChrome(root)
    expect(chrome.shadow).toEqual([])
    root.remove()
  })

  it('measures an outline outside the box without warning, and warns once when asked, not for an inset one', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const outlined = (offset: string) => {
      const element = document.createElement('div')
      element.style.outlineStyle = 'solid'
      element.style.outlineWidth = '1px'
      element.style.outlineOffset = offset
      return element
    }
    const outset = outlined('0px')
    const inset = outlined('-1px')
    document.body.append(outset, inset)
    expect(measureSurfaceChrome(inset).outset).toBe(0)
    expect(measureSurfaceChrome(outset)).toMatchObject({ outset: 1, outlines: [{ width: 1, offset: 0, style: 'solid', radii: [0, 0, 0, 0] }] })
    expect(warn).not.toHaveBeenCalled()
    warnOutlineOutside(inset)
    expect(warn).not.toHaveBeenCalled()
    warnOutlineOutside(outset)
    warnOutlineOutside(outset)
    expect(warn).toHaveBeenCalledTimes(1)
    expect(warn.mock.calls[0]?.[1]).toBe(outset)
    const unset = outlined('')
    document.body.append(unset)
    expect(measureSurfaceChrome(unset).outset).toBe(1)
    warn.mockRestore()
    outset.remove()
    inset.remove()
    unset.remove()
  })

  it('warns for an outline on a descendant that fills the root, and not on a smaller one', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const wrapped = (width: number) => {
      const root = document.createElement('div')
      const content = document.createElement('div')
      content.style.outlineStyle = 'solid'
      content.style.outlineWidth = '2px'
      root.appendChild(content)
      document.body.appendChild(root)
      Object.defineProperty(root, 'offsetWidth', { value: 760 })
      Object.defineProperty(content, 'offsetWidth', { value: width })
      return { root, content }
    }
    const smaller = wrapped(340)
    warnOutlineOutside(smaller.root)
    expect(warn).not.toHaveBeenCalled()
    const filling = wrapped(760)
    warnOutlineOutside(filling.root)
    expect(warn).toHaveBeenCalledTimes(1)
    expect(warn.mock.calls[0]?.[1]).toBe(filling.content)
    warn.mockRestore()
    smaller.root.remove()
    filling.root.remove()
  })
})

describe('chromeEquals', () => {
  /** One corner set per call — the test below mutates the second copy. */
  const FOUR_EQUAL_RADII = (): [number, number, number, number] => [14, 14, 14, 14]

  it('compares radii and layers by value', () => {
    const a = {
      radii: FOUR_EQUAL_RADII(),
      shadow: parseBoxShadow('rgba(0, 0, 0, 0.3) 0px 6px 18px -12px'),
      outlines: [],
      outset: 21,
      boxAlpha: 1,
      cornersCarried: true,
    }
    const b = {
      radii: FOUR_EQUAL_RADII(),
      shadow: parseBoxShadow('rgba(0, 0, 0, 0.3) 0px 6px 18px -12px'),
      outlines: [{ width: 2, offset: 3, style: 'solid', color: 'rgb(37, 99, 235)', radii: FOUR_EQUAL_RADII() }],
      outset: 21,
      boxAlpha: 1,
      cornersCarried: true,
    }
    expect(chromeEquals(a, b)).toBe(false)
    b.outlines = []
    expect(chromeEquals(a, b)).toBe(true)
    b.outset = 22
    expect(chromeEquals(a, b)).toBe(false)
    b.outset = 21
    b.cornersCarried = false
    expect(chromeEquals(a, b)).toBe(false)
    b.cornersCarried = true
    b.boxAlpha = 0.5
    expect(chromeEquals(a, b)).toBe(false)
    b.boxAlpha = 1
    b.radii[2] = 12
    expect(chromeEquals(a, b)).toBe(false)
    b.radii[2] = 14
    b.shadow[0]!.spread = -10
    expect(chromeEquals(a, b)).toBe(false)
    b.shadow[0]!.spread = -12
    b.shadow[0]!.color[3] = 0.4
    expect(chromeEquals(a, b)).toBe(false)
    b.shadow = []
    expect(chromeEquals(a, b)).toBe(false)
  })
})
