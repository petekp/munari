// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { setCaptureEngine, type CaptureEngine } from '@munari/core'
import { directMediaCandidate } from './directMediaCandidate'
import { canUseDirectMediaKind, directMediaVideoRefusal, inspectDirectMedia } from './directMediaDetect'

const unavailableEngine: CaptureEngine = {
  name: 'html-in-canvas',
  native: true,
  honorsSurfaceLive: true,
  available: () => false,
  createSource: () => { throw new Error('unreachable') },
  refusal: 'unavailable',
}

const snapdomEngine: CaptureEngine = {
  name: 'snapdom',
  native: false,
  honorsSurfaceLive: false,
  available: () => true,
  createSource: () => { throw new Error('unreachable') },
  refusal: 'unavailable',
}

const nativeEngine: CaptureEngine = {
  name: 'html-in-canvas',
  native: true,
  honorsSurfaceLive: true,
  available: () => true,
  createSource: () => { throw new Error('unreachable') },
  refusal: 'unavailable',
}

afterEach(() => {
  setCaptureEngine(null)
  document.body.innerHTML = ''
  vi.restoreAllMocks()
})

function wrap(html: string): HTMLDivElement {
  const div = document.createElement('div')
  div.innerHTML = html
  document.body.append(div)
  return div
}

describe('inspectDirectMedia', () => {
  it('accepts single plain img or video elements', () => {
    for (const [html, kind] of [
      ['<img src="a.png" />', 'img'],
      ['<video muted playsinline></video>', 'video'],
    ] as const) {
      const root = wrap(html)
      expect(inspectDirectMedia(root)).toMatchObject({ eligible: true, kind })
    }
  })

  it('refuses canvas elements, multiple elements, text nodes, and non-media elements', () => {
    expect(inspectDirectMedia(wrap('<canvas width="10" height="10"></canvas>'))).toEqual({ eligible: false, refusal: null })
    expect(inspectDirectMedia(wrap('<img /><p>caption</p>'))).toEqual({ eligible: false, refusal: null })
    expect(inspectDirectMedia(wrap('hello <img />'))).toEqual({ eligible: false, refusal: null })
    expect(inspectDirectMedia(wrap('<button>click</button>'))).toEqual({ eligible: false, refusal: null })
    expect(inspectDirectMedia(null)).toEqual({ eligible: false, refusal: null })
  })

  it('ignores whitespace text around a single media child', () => {
    const root = wrap('\n  <img src="a.png" />\n')
    expect(inspectDirectMedia(root)).toMatchObject({ eligible: true, kind: 'img' })
  })

  it('accepts solid uniform-color borders and calc() object-position', () => {
    const root = wrap('<img src="a.png" />')
    const img = root.firstElementChild
    if (!(img instanceof HTMLImageElement)) throw new Error('expected img')
    img.style.borderTopWidth = '2px'
    img.style.borderRightWidth = '2px'
    img.style.borderBottomWidth = '2px'
    img.style.borderLeftWidth = '2px'
    img.style.borderTopStyle = 'solid'
    img.style.borderRightStyle = 'solid'
    img.style.borderBottomStyle = 'solid'
    img.style.borderLeftStyle = 'solid'
    img.style.borderTopColor = 'rgb(255, 0, 0)'
    img.style.borderRightColor = 'rgb(255, 0, 0)'
    img.style.borderBottomColor = 'rgb(255, 0, 0)'
    img.style.borderLeftColor = 'rgb(255, 0, 0)'
    img.style.objectPosition = 'calc(100% - 10px) 0%'
    expect(inspectDirectMedia(root)).toMatchObject({ eligible: true, kind: 'img' })
  })

  it('refuses every style outside the allowlist', () => {
    const cases: Array<readonly [string, string, 'root' | 'img']> = [
      ['filter', 'blur(4px)', 'img'],
      ['opacity', '0.5', 'root'],
      ['opacity', '0.5', 'img'],
      ['transform', 'rotate(10deg)', 'img'],
      ['box-shadow', '0 4px 12px rgba(0,0,0,0.5)', 'img'],
      ['outline-style', 'solid', 'img'],
      ['background-image', 'linear-gradient(90deg, #f00, #00f)', 'img'],
      ['backdrop-filter', 'blur(4px)', 'img'],
      ['rotate', '12deg', 'img'],
      ['scale', '0.9', 'img'],
      ['translate', '4px 8px', 'img'],
      ['overflow-x', 'auto', 'root'],
      ['object-position', 'calc(100% - 1em) 0%', 'img'],
      ['image-rendering', 'crisp-edges', 'img'],
      ['image-rendering', '-webkit-optimize-contrast', 'img'],
      ['corner-shape', 'squircle', 'img'],
      ['object-view-box', 'inset(20% 10% 0% 30%)', 'img'],
    ]
    for (const [prop, value, target] of cases) {
      const root = wrap('<img src="a.png" />')
      const img = root.firstElementChild
      if (!(img instanceof HTMLImageElement)) throw new Error('expected img')
      ;(target === 'root' ? root : img).style.setProperty(prop, value)
      expect(inspectDirectMedia(root), `${target} ${prop}: ${value}`).toEqual({ eligible: false, refusal: null })
    }
  })

  it('refuses elliptical corner radii', () => {
    const realGetComputed = globalThis.getComputedStyle.bind(globalThis)
    for (const radius of ['12px 6px', '12px / 6px']) {
      const root = wrap('<img src="a.png" />')
      const img = root.firstElementChild
      if (!(img instanceof HTMLImageElement)) throw new Error('expected img')
      vi.spyOn(globalThis, 'getComputedStyle').mockImplementation((el, pseudo) => {
        const base = realGetComputed(el, pseudo)
        if (el !== img || pseudo) return base
        const copy = Object.create(null)
        Object.defineProperty(copy, 'borderTopLeftRadius', { value: radius })
        Object.defineProperty(copy, 'getPropertyValue', { value: (prop: string) => base.getPropertyValue(prop) })
        for (const prop of [
          'outlineStyle', 'mixBlendMode', 'opacity', 'backgroundColor', 'backgroundClip',
          'borderTopWidth', 'borderRightWidth', 'borderBottomWidth', 'borderLeftWidth',
          'borderTopStyle', 'borderRightStyle', 'borderBottomStyle', 'borderLeftStyle',
          'borderTopColor', 'borderRightColor', 'borderBottomColor', 'borderLeftColor',
          'borderTopRightRadius', 'borderBottomRightRadius', 'borderBottomLeftRadius',
          'overflowX', 'overflowY', 'objectFit', 'objectPosition', 'imageRendering', 'visibility',
        ] as const) {
          Object.defineProperty(copy, prop, { value: '' })
        }
        // SAFETY: `copy` provides every CSSStyleDeclaration member `isDirectMediaStyleAllowed` reads.
        return copy as CSSStyleDeclaration
      })
      expect(inspectDirectMedia(root), radius).toEqual({ eligible: false, refusal: null })
      vi.restoreAllMocks()
    }
  })

  it('refuses dashed, dotted, and multi-color borders', () => {
    for (const bStyle of ['dashed', 'dotted'] as const) {
      const root = wrap('<img src="a.png" />')
      const img = root.firstElementChild
      if (!(img instanceof HTMLImageElement)) throw new Error('expected img')
      img.style.borderTopWidth = '2px'
      img.style.borderTopStyle = bStyle
      img.style.borderTopColor = 'rgb(255, 255, 255)'
      expect(inspectDirectMedia(root), bStyle).toEqual({ eligible: false, refusal: null })
    }

    const root = wrap('<img src="a.png" />')
    const img = root.firstElementChild
    if (!(img instanceof HTMLImageElement)) throw new Error('expected img')
    img.style.borderTopWidth = '2px'
    img.style.borderRightWidth = '2px'
    img.style.borderTopStyle = 'solid'
    img.style.borderRightStyle = 'solid'
    img.style.borderTopColor = 'rgb(255, 0, 0)'
    img.style.borderRightColor = 'rgb(0, 0, 255)'
    expect(inspectDirectMedia(root), 'multicolor').toEqual({ eligible: false, refusal: null })
  })

  it('allows inherited visibility: hidden on both root and video when held', () => {
    const root = wrap('<video muted></video>')
    const video = root.firstElementChild
    if (!(video instanceof HTMLVideoElement)) throw new Error('expected video')
    root.style.visibility = 'hidden'
    video.style.visibility = 'hidden'
    expect(inspectDirectMedia(root)).toMatchObject({ eligible: true, kind: 'video' })

    root.style.visibility = 'visible'
    expect(inspectDirectMedia(root)).toEqual({ eligible: false, refusal: null })
  })

  it('returns typed refusals for video controls', () => {
    const root = wrap('<video controls></video>')
    const video = root.firstElementChild
    if (!(video instanceof HTMLVideoElement)) throw new Error('expected video')
    expect(directMediaVideoRefusal(video)).toBe('video-controls')
    expect(inspectDirectMedia(root)).toEqual({ eligible: false, refusal: 'video-controls' })
  })

  it('refuses any unknown computed property differing from the UA baseline', () => {
    const freshDoc = document.implementation.createHTMLDocument('baseline-test')
    const root = freshDoc.createElement('div')
    const img = freshDoc.createElement('img')
    img.src = 'a.png'
    root.append(img)
    freshDoc.body.append(root)
    const realGetComputed = globalThis.getComputedStyle.bind(globalThis)
    const baseProps = Array.from({ length: 24 }, (_, i) => `prop-${i}`)
    const makeStyle = (el: Element, base: CSSStyleDeclaration) => {
      const overrides: Record<string, string> = el === img ? { 'mystery-paint-effect': 'fancy' } : {}
      const values = new Map<string, string>(baseProps.map((p) => [p, '0']))
      values.set('mystery-paint-effect', overrides['mystery-paint-effect'] ?? 'none')
      const keys = [...values.keys()]
      const copy = Object.create(null)
      Object.defineProperty(copy, 'length', { value: keys.length })
      Object.defineProperty(copy, 'getPropertyValue', { value: (prop: string) => values.get(prop) ?? base.getPropertyValue(prop) })
      for (const [prop, val] of [
        ['color', 'rgb(0, 0, 0)'], ['outlineStyle', 'none'], ['mixBlendMode', 'normal'], ['opacity', '1'],
        ['backgroundColor', 'rgba(0, 0, 0, 0)'], ['backgroundClip', 'border-box'],
        ['borderTopWidth', '0px'], ['borderRightWidth', '0px'], ['borderBottomWidth', '0px'], ['borderLeftWidth', '0px'],
        ['borderTopStyle', 'none'], ['borderRightStyle', 'none'], ['borderBottomStyle', 'none'], ['borderLeftStyle', 'none'],
        ['borderTopColor', 'rgb(0, 0, 0)'], ['borderRightColor', 'rgb(0, 0, 0)'], ['borderBottomColor', 'rgb(0, 0, 0)'], ['borderLeftColor', 'rgb(0, 0, 0)'],
        ['borderTopLeftRadius', '0px'], ['borderTopRightRadius', '0px'], ['borderBottomRightRadius', '0px'], ['borderBottomLeftRadius', '0px'],
        ['overflowX', 'visible'], ['overflowY', 'visible'], ['objectFit', 'fill'], ['objectPosition', '50% 50%'],
        ['imageRendering', 'auto'], ['visibility', 'visible'],
      ] as const) {
        Object.defineProperty(copy, prop, { value: val })
      }
      keys.forEach((k, i) => { Object.defineProperty(copy, i, { value: k }) })
      // SAFETY: `copy` implements every CSSStyleDeclaration member `directMediaStyle` reads.
      return copy as CSSStyleDeclaration
    }
    vi.spyOn(globalThis, 'getComputedStyle').mockImplementation((el, pseudo) => {
      const base = realGetComputed(el, pseudo)
      return pseudo ? base : makeStyle(el, base)
    })
    expect(inspectDirectMedia(root)).toEqual({ eligible: false, refusal: null })
  })
})

describe('directMediaCandidate and canUseDirectMediaKind', () => {
  it('activates for img only when no capture engine is available', () => {
    const root = wrap('<img src="a.png" />')
    setCaptureEngine(unavailableEngine)
    expect(directMediaCandidate(root)).toMatchObject({ kind: 'img' })
    expect(canUseDirectMediaKind(root, 'img')).toBe(true)
    setCaptureEngine(snapdomEngine)
    expect(directMediaCandidate(root)).toBeNull()
    expect(canUseDirectMediaKind(root, 'img')).toBe(false)
    setCaptureEngine(nativeEngine)
    expect(directMediaCandidate(root)).toBeNull()
    expect(canUseDirectMediaKind(root, 'img')).toBe(false)
  })

  it('activates for video when capture is unavailable, non-native (snapDOM), or lacks moveBefore', () => {
    const root = wrap('<video muted></video>')
    setCaptureEngine(unavailableEngine)
    expect(directMediaCandidate(root)).toMatchObject({ kind: 'video' })
    expect(canUseDirectMediaKind(root, 'video')).toBe(true)
    setCaptureEngine(snapdomEngine)
    expect(directMediaCandidate(root)).toMatchObject({ kind: 'video' })
    expect(canUseDirectMediaKind(root, 'video')).toBe(true)
    setCaptureEngine(nativeEngine)
    const hasMoveBefore = 'moveBefore' in root
    if (hasMoveBefore) expect(directMediaCandidate(root)).toBeNull()
    else expect(directMediaCandidate(root)).toMatchObject({ kind: 'video' })
    expect(canUseDirectMediaKind(root, 'video')).toBe(!hasMoveBefore)
  })

  it('returns null for null root, non-media, multiple children, and non-whitespace text', () => {
    setCaptureEngine(unavailableEngine)
    expect(directMediaCandidate(null)).toBeNull()
    expect(directMediaCandidate(wrap('<canvas width="10" height="10"></canvas>'))).toBeNull()
    expect(directMediaCandidate(wrap('<img /><p>caption</p>'))).toBeNull()
    expect(directMediaCandidate(wrap('hello <img />'))).toBeNull()
    expect(directMediaCandidate(wrap('<button>click</button>'))).toBeNull()
  })

  it('ignores whitespace around a single media child and never reads computed styles', () => {
    const gcs = vi.spyOn(globalThis, 'getComputedStyle')
    setCaptureEngine(unavailableEngine)
    expect(directMediaCandidate(wrap('\n  <img src="a.png" />\n'))).toMatchObject({ kind: 'img' })

    const imgRoot = wrap('<img src="a.png" />')
    setCaptureEngine(nativeEngine)
    expect(directMediaCandidate(imgRoot)).toBeNull()
    setCaptureEngine(snapdomEngine)
    expect(directMediaCandidate(imgRoot)).toBeNull()
    expect(gcs).not.toHaveBeenCalled()
  })
})
