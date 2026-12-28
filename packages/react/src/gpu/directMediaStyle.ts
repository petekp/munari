// Direct media style allowlist and box measurement — decides which CSS
// properties `directMediaSource.ts` reproduces faithfully and computes the
// media element's actual box inside its Surface root.
//
// The law: compare every computed property on `root` and `media` against a
// plain UA baseline element (`<div>`, `<img>`, `<video>`) inside a closed
// shadow root with `all: initial`, cached once per `Document`. Only
// properties `directMediaSource.ts` explicitly reproduces or pure layout/box/
// interaction/typography-cascade properties that cannot paint pixels on a
// single media element are allowed to differ from the baseline. Anything else
// (such as `corner-shape: squircle`, `object-view-box`, `image-rendering:
// crisp-edges`, shadows, outlines, gradients, filters, masks, or transforms)
// is refused so the Surface falls back to DOM capture or stays on the page.
//
// Ownership: `@petepetrash/munari/gpu`; consumed by `directMediaDetect.ts` and
// `directMediaSource.ts`.

import { parseObjectPosition } from '@munari/core'

export interface BoxInsets {
  readonly bL: number
  readonly bT: number
  readonly bR: number
  readonly bB: number
  readonly pL: number
  readonly pT: number
  readonly pR: number
  readonly pB: number
}

export interface MediaBox {
  readonly x: number
  readonly y: number
  readonly w: number
  readonly h: number
}

export function parsePx(value: string): number {
  const parsed = Number.parseFloat(value)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0
}

export function isOpaqueOrVisibleColor(color: string): boolean {
  return color !== '' && color !== 'transparent' && color !== 'rgba(0, 0, 0, 0)'
}

export function boxInsets(style: CSSStyleDeclaration): BoxInsets {
  return {
    bL: parsePx(style.borderLeftWidth),
    bT: parsePx(style.borderTopWidth),
    bR: parsePx(style.borderRightWidth),
    bB: parsePx(style.borderBottomWidth),
    pL: parsePx(style.paddingLeft),
    pT: parsePx(style.paddingTop),
    pR: parsePx(style.paddingRight),
    pB: parsePx(style.paddingBottom),
  }
}

export interface BorderColorResult {
  readonly ok: boolean
  readonly color: string
}

/**
 * Checks all 4 border sides: every side with positive width must be `solid`
 * and all visible sides must share the exact same color.
 */
export function visibleBorderColor(style: CSSStyleDeclaration): BorderColorResult {
  const sides = [
    [parsePx(style.borderTopWidth), style.borderTopStyle, style.borderTopColor],
    [parsePx(style.borderRightWidth), style.borderRightStyle, style.borderRightColor],
    [parsePx(style.borderBottomWidth), style.borderBottomStyle, style.borderBottomColor],
    [parsePx(style.borderLeftWidth), style.borderLeftStyle, style.borderLeftColor],
  ] as const
  let color: string | null = null
  for (const [width, bStyle, bColor] of sides) {
    if (width <= 0) continue
    if (bStyle !== '' && bStyle !== 'solid') return { ok: false, color: '' }
    if (color === null) color = bColor
    else if (bColor !== color) return { ok: false, color: '' }
  }
  return { ok: true, color: color ?? '' }
}

const ALLOWED_OVERFLOW = new Set(['', 'visible', 'hidden', 'clip'])
const ALLOWED_OBJECT_FIT = new Set(['', 'fill', 'contain', 'cover', 'none', 'scale-down'])
// `crisp-edges` and `-webkit-optimize-contrast` use nearest/sharp scaling that `drawImage` does not match.
const ALLOWED_IMAGE_RENDERING = new Set(['', 'auto', 'smooth', 'high-quality', 'pixelated'])
const ALLOWED_ZOOM = new Set(['', '1', 'normal'])
const ALLOWED_CONTENT_VISIBILITY = new Set(['', 'visible'])
const ALLOWED_BG_CLIP = new Set(['', 'border-box'])
const ALLOWED_PSEUDO = new Set(['', 'none', 'normal'])

// Properties validated directly by `checkCommonStyle` or `isDirectMediaStyleAllowed`.
const EXPLICITLY_CHECKED_PROPS = new Set([
  'background-color', 'background-clip',
  'border-top-width', 'border-right-width', 'border-bottom-width', 'border-left-width',
  'border-top-style', 'border-right-style', 'border-bottom-style', 'border-left-style',
  'border-top-color', 'border-right-color', 'border-bottom-color', 'border-left-color',
  'border-top-left-radius', 'border-top-right-radius', 'border-bottom-right-radius', 'border-bottom-left-radius',
  'border-block-start-width', 'border-block-end-width', 'border-inline-start-width', 'border-inline-end-width',
  'border-block-start-style', 'border-block-end-style', 'border-inline-start-style', 'border-inline-end-style',
  'border-block-start-color', 'border-block-end-color', 'border-inline-start-color', 'border-inline-end-color',
  'border-start-start-radius', 'border-start-end-radius', 'border-end-start-radius', 'border-end-end-radius',
  'padding-top', 'padding-right', 'padding-bottom', 'padding-left',
  'padding-block-start', 'padding-block-end', 'padding-inline-start', 'padding-inline-end',
  'overflow-x', 'overflow-y', 'overflow-block', 'overflow-inline',
  'object-fit', 'object-position', 'image-rendering', 'visibility',
])

// Pure layout, interaction, typography-cascade, and origin aliases that cannot
// paint pixels on a single `<img>`/`<video>` beyond `measureMediaBoxInRoot`.
const BENIGN_DIFF_PROPS = new Set([
  'display', 'position', 'top', 'right', 'bottom', 'left', 'inset-block-start', 'inset-block-end', 'inset-inline-start', 'inset-inline-end',
  'float', 'clear', 'z-index', 'box-sizing', 'vertical-align', 'aspect-ratio', 'contain', 'isolation', 'will-change',
  'width', 'height', 'min-width', 'min-height', 'max-width', 'max-height',
  'inline-size', 'block-size', 'min-inline-size', 'min-block-size', 'max-inline-size', 'max-block-size',
  'margin-top', 'margin-right', 'margin-bottom', 'margin-left',
  'margin-block-start', 'margin-block-end', 'margin-inline-start', 'margin-inline-end',
  'flex-basis', 'flex-direction', 'flex-grow', 'flex-shrink', 'flex-wrap',
  'grid-auto-columns', 'grid-auto-flow', 'grid-auto-rows', 'grid-column-end', 'grid-column-start', 'grid-row-end', 'grid-row-start',
  'grid-template-areas', 'grid-template-columns', 'grid-template-rows',
  'align-content', 'align-items', 'align-self', 'justify-content', 'justify-items', 'justify-self', 'order', 'gap', 'row-gap', 'column-gap',
  'cursor', 'pointer-events', 'user-select', '-webkit-user-select', 'touch-action', 'draggable', '-webkit-user-drag',
  'color', 'font-family', 'font-size', 'font-style', 'font-weight', 'font-variant', 'font-variant-ligatures',
  'font-variant-caps', 'font-variant-numeric', 'font-variant-east-asian', 'font-variant-alternates', 'font-variant-position',
  'font-stretch', 'font-kerning', 'font-optical-sizing', 'font-feature-settings', 'font-variation-settings', 'font-size-adjust',
  'font-synthesis-weight', 'font-synthesis-style', 'font-synthesis-small-caps', 'font-palette',
  'line-height', 'letter-spacing', 'word-spacing', 'text-align', 'text-align-last', 'text-indent', 'text-transform',
  'text-rendering', 'text-wrap-mode', 'text-wrap-style', 'white-space', 'white-space-collapse', 'overflow-wrap', 'word-break',
  'hyphens', 'tab-size', 'quotes', 'list-style-type', 'list-style-position', 'list-style-image',
  '-webkit-font-smoothing', '-moz-osx-font-smoothing', '-webkit-text-size-adjust', '-webkit-tap-highlight-color',
  'transform-origin', 'perspective-origin',
  'scroll-margin-top', 'scroll-margin-right', 'scroll-margin-bottom', 'scroll-margin-left',
  'scroll-margin-block-start', 'scroll-margin-block-end', 'scroll-margin-inline-start', 'scroll-margin-inline-end',
  'scroll-padding-top', 'scroll-padding-right', 'scroll-padding-bottom', 'scroll-padding-left',
  'scroll-padding-block-start', 'scroll-padding-block-end', 'scroll-padding-inline-start', 'scroll-padding-inline-end',
  'scrollbar-color', 'scrollbar-width', 'overscroll-behavior-x', 'overscroll-behavior-y',
  'overscroll-behavior-inline', 'overscroll-behavior-block', 'color-scheme', 'print-color-adjust',
  'forced-color-adjust', 'accent-color', 'caret-color', 'text-decoration-color', 'text-emphasis-color',
  'column-rule-color', '-webkit-text-fill-color', '-webkit-text-stroke-color', 'outline-color',
  'border-collapse', 'border-spacing', 'caption-side', 'empty-cells', 'table-layout', 'unicode-bidi',
  'writing-mode', 'direction', 'dominant-baseline', 'text-anchor', 'fill', 'stroke', 'stop-color', 'flood-color', 'lighting-color',
  '-webkit-border-horizontal-spacing', '-webkit-border-vertical-spacing', '-webkit-text-emphasis-color', '-webkit-locale',
  'container-type', 'container-name', 'anchor-name', 'position-anchor',
])

// Explicit fallback list for environments without a full computed-style map (e.g. happy-dom).
const FALLBACK_REFUSED_PROPS = [
  'filter', 'backdrop-filter', '-webkit-backdrop-filter', 'clip-path', 'mask-image', '-webkit-mask-image',
  'transform', 'rotate', 'scale', 'translate', 'perspective', 'offset-path', 'box-shadow',
  'background-image', 'border-image-source', 'corner-shape', 'object-view-box',
] as const

type BaselineTag = 'div' | 'img' | 'video'
type BaselineEntry = { readonly map: Map<string, string>; readonly color: string }
type BaselineStyles = Readonly<Record<BaselineTag, BaselineEntry>>

const documentBaselines = new WeakMap<Document, BaselineStyles>()

function readBaseline(tag: BaselineTag, container: ShadowRoot): BaselineEntry {
  const el = container.ownerDocument.createElement(tag)
  container.append(el)
  const cs = getComputedStyle(el)
  const map = new Map<string, string>()
  for (let i = 0; i < cs.length; i += 1) {
    const prop = cs[i]
    if (prop) map.set(prop, cs.getPropertyValue(prop))
  }
  return { map, color: cs.color }
}

function getBaseline(doc: Document, tag: BaselineTag): BaselineEntry {
  let cached = documentBaselines.get(doc)
  if (!cached) {
    const host = doc.createElement('div')
    host.style.cssText = 'all:initial;position:fixed;left:-9999px;top:-9999px;visibility:hidden;pointer-events:none;'
    const shadow = host.attachShadow({ mode: 'closed' })
    doc.documentElement.append(host)
    try {
      cached = {
        div: readBaseline('div', shadow),
        img: readBaseline('img', shadow),
        video: readBaseline('video', shadow),
      }
    } finally {
      host.remove()
    }
    documentBaselines.set(doc, cached)
  }
  return cached[tag]
}

function isNoneOrEmpty(value: string): boolean {
  return value === '' || value === 'none'
}

function isCircularRadius(value: string): boolean {
  if (value === '') return true
  // Reject elliptical two-value or slash radii that `resolveRadii` drops.
  if (value.includes('/')) return false
  return value.trim().split(/\s+/).length === 1
}

function hasAllowedPseudo(el: Element, pseudo: '::before' | '::after'): boolean {
  return ALLOWED_PSEUDO.has(getComputedStyle(el, pseudo).content)
}

function hasCircularRadii(style: CSSStyleDeclaration): boolean {
  return (
    isCircularRadius(style.borderTopLeftRadius) &&
    isCircularRadius(style.borderTopRightRadius) &&
    isCircularRadius(style.borderBottomRightRadius) &&
    isCircularRadius(style.borderBottomLeftRadius)
  )
}

function matchesBaseline(style: CSSStyleDeclaration, doc: Document, tag: BaselineTag): boolean {
  const baseline = getBaseline(doc, tag)
  if (baseline.map.size < 20) return true
  const elColor = style.color
  for (let i = 0; i < style.length; i += 1) {
    const prop = style[i]
    if (!prop || prop.startsWith('--')) continue
    if (EXPLICITLY_CHECKED_PROPS.has(prop) || BENIGN_DIFF_PROPS.has(prop)) continue
    const baseVal = baseline.map.get(prop)
    const val = style.getPropertyValue(prop)
    if (val === baseVal) continue
    if (prop.endsWith('color') && val === elColor && baseVal === baseline.color) continue
    return false
  }
  return true
}

const ALLOWED_CORNER_SHAPE = new Set(['', 'round', 'superellipse(1)'])

function hasDisallowedFallbackProp(style: CSSStyleDeclaration): boolean {
  for (const prop of FALLBACK_REFUSED_PROPS) {
    const val = style.getPropertyValue(prop)
    if (prop === 'corner-shape') {
      if (!ALLOWED_CORNER_SHAPE.has(val)) return true
    } else if (!isNoneOrEmpty(val)) {
      return true
    }
  }
  return false
}

function checkCommonStyle(el: Element, style: CSSStyleDeclaration, tag: BaselineTag): boolean {
  if (hasDisallowedFallbackProp(style)) return false
  if (!isNoneOrEmpty(style.outlineStyle)) return false
  if (style.mixBlendMode !== '' && style.mixBlendMode !== 'normal') return false
  if (style.opacity !== '' && style.opacity !== '1') return false
  if (isOpaqueOrVisibleColor(style.backgroundColor) && !ALLOWED_BG_CLIP.has(style.backgroundClip)) return false
  if (!visibleBorderColor(style).ok || !hasCircularRadii(style)) return false
  if (!ALLOWED_OVERFLOW.has(style.overflowX) || !ALLOWED_OVERFLOW.has(style.overflowY)) return false
  if (!ALLOWED_ZOOM.has(style.getPropertyValue('zoom'))) return false
  if (!ALLOWED_CONTENT_VISIBILITY.has(style.getPropertyValue('content-visibility'))) return false
  if (!hasAllowedPseudo(el, '::before') || !hasAllowedPseudo(el, '::after')) return false
  return matchesBaseline(style, el.ownerDocument, tag)
}

function hasVisibleOverflow(root: HTMLElement, media: Element, rootStyle: CSSStyleDeclaration): boolean {
  const rootRect = root.getBoundingClientRect()
  if (rootRect.width <= 0 || rootRect.height <= 0) return false
  const mediaRect = media.getBoundingClientRect()
  const visibleX = rootStyle.overflowX === '' || rootStyle.overflowX === 'visible'
  const visibleY = rootStyle.overflowY === '' || rootStyle.overflowY === 'visible'
  if (visibleX && (mediaRect.left < rootRect.left - 0.5 || mediaRect.right > rootRect.right + 0.5)) return true
  if (visibleY && (mediaRect.top < rootRect.top - 0.5 || mediaRect.bottom > rootRect.bottom + 0.5)) return true
  return false
}

/**
 * Returns true only when every computed style on `root` and `media` is
 * reproduced by `directMediaSource.ts`.
 */
export function isDirectMediaStyleAllowed(root: HTMLElement, media: Element): boolean {
  const rootStyle = getComputedStyle(root)
  const mediaStyle = getComputedStyle(media)
  const mediaTag: BaselineTag = media instanceof HTMLVideoElement ? 'video' : 'img'
  if (!checkCommonStyle(root, rootStyle, 'div') || !checkCommonStyle(media, mediaStyle, mediaTag)) return false
  if (!ALLOWED_OBJECT_FIT.has(mediaStyle.objectFit)) return false
  if (parseObjectPosition(mediaStyle.objectPosition || '50% 50%', 100, 100, 50, 50) === null) return false
  if (!ALLOWED_IMAGE_RENDERING.has(mediaStyle.imageRendering)) return false
  // When `pageEl` is held hidden (`visibility: hidden`), `root` and `media`
  // inherit `hidden`; only reject media hidden independently of a visible root.
  const rootVisible = rootStyle.visibility === '' || rootStyle.visibility === 'visible'
  if (rootVisible && mediaStyle.visibility !== '' && mediaStyle.visibility !== 'visible') return false
  return !hasVisibleOverflow(root, media, rootStyle)
}

/**
 * Measures `media`'s border box in `root`'s CSS pixel coordinates so small or
 * inline media elements are drawn at their actual box instead of stretched to
 * the root content box. Falls back to the root content box when layout rects
 * are unavailable (e.g. `happy-dom`).
 */
export function measureMediaBoxInRoot(
  root: HTMLElement,
  media: Element,
  cssW: number,
  cssH: number,
  rootIn: BoxInsets,
): MediaBox {
  const rootRect = root.getBoundingClientRect()
  const mediaRect = media.getBoundingClientRect()
  if (rootRect.width > 0 && rootRect.height > 0) {
    const invX = cssW / rootRect.width
    const invY = cssH / rootRect.height
    return {
      x: (mediaRect.left - rootRect.left) * invX,
      y: (mediaRect.top - rootRect.top) * invY,
      w: mediaRect.width * invX,
      h: mediaRect.height * invY,
    }
  }
  return {
    x: rootIn.bL + rootIn.pL,
    y: rootIn.bT + rootIn.pT,
    w: Math.max(0, cssW - rootIn.bL - rootIn.bR - rootIn.pL - rootIn.pR),
    h: Math.max(0, cssH - rootIn.bT - rootIn.bB - rootIn.pT - rootIn.pB),
  }
}

function borderColorSig(s: CSSStyleDeclaration): string {
  const tw = parsePx(s.borderTopWidth)
  const rw = parsePx(s.borderRightWidth)
  const bw = parsePx(s.borderBottomWidth)
  const lw = parsePx(s.borderLeftWidth)
  if (tw <= 0 && rw <= 0 && bw <= 0 && lw <= 0) return ''
  return `${tw}|${rw}|${bw}|${lw}|${s.borderTopStyle}|${s.borderRightStyle}|${s.borderBottomStyle}|${s.borderLeftStyle}|${s.borderTopColor}|${s.borderRightColor}|${s.borderBottomColor}|${s.borderLeftColor}`
}

/**
 * Compact signature of every computed style and box metric that affects pixels.
 */
export function directMediaStyleKey(
  root: HTMLElement,
  media: Element,
  cssW: number,
  cssH: number,
  rs: CSSStyleDeclaration = getComputedStyle(root),
  ms: CSSStyleDeclaration = getComputedStyle(media),
): string {
  const box = measureMediaBoxInRoot(root, media, cssW, cssH, boxInsets(rs))
  return (
    `${cssW}|${cssH}|${box.x.toFixed(2)}|${box.y.toFixed(2)}|${box.w.toFixed(2)}|${box.h.toFixed(2)}|` +
    `${rs.backgroundColor}|${borderColorSig(rs)}|${rs.borderTopLeftRadius}|${rs.borderTopRightRadius}|${rs.borderBottomRightRadius}|${rs.borderBottomLeftRadius}|${rs.overflowX}|${rs.overflowY}|` +
    `${ms.backgroundColor}|${borderColorSig(ms)}|${ms.paddingTop}|${ms.paddingRight}|${ms.paddingBottom}|${ms.paddingLeft}|${ms.borderTopLeftRadius}|${ms.borderTopRightRadius}|${ms.borderBottomRightRadius}|${ms.borderBottomLeftRadius}|` +
    `${ms.objectFit}|${ms.objectPosition}|${ms.imageRendering}`
  )
}
