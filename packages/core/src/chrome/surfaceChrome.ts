// Surface chrome — the visual truth a Surface inherits from its own DOM.
//
// A Surface's texture is a rectangle, but the element painted into it almost
// never is: real components have border-radius, and they cast box-shadows the
// rasterizer cannot capture (an outer shadow paints OUTSIDE the element's
// layout box, and the rasterizer only captures the box). Worse, the corners
// of the texture are not even transparent — the drawn subtree's content root
// carries the consumer's app background, so the region outside a rounded
// corner is opaquely painted in the app's background color (measured: corner
// texel 255,255,255,255 outside a 14px corner radius). The texture cannot say
// where the element ends; only the element's computed style can.
//
// So the element is measured, and the measurement is the API:
//
//   - `measureSurfaceChrome` reads computed border-radius and box-shadow off
//     the drawn subtree (walking a single-child chain, because a mounted
//     component's own root sits some containers deep). In development it
//     also warns once when the root's outline paints outside its box.
//   - A consumer re-measures on the compositor's own paint signal, so a style
//     change reaches the mask on the frame its pixels change, and an idle
//     surface never measures at all (`chromeEquals` is what lets it drop a
//     re-measure that came back identical — "style-equality dropping").
//   - The radius becomes an analytic signed distance (`surfaceRadiusSd`):
//     corners are cut by geometry, resolution-independent, crisp at every LOD
//     tier — not by texture alpha, which is opaque there.
//   - `cornersCarried` says when the texture alpha is not opaque there:
//     nothing above the rounded element paints, so the capture already holds
//     the page's own antialiased arc, and a material that cut it again drew
//     a black 1 px border at a 6 px corner 16 levels lighter than the page
//     at device scale 1 (gate:handoff-fidelity scene/home, 2026-12-07;
//     decisions.md #118).
//   - The shadow layers become data (`SurfaceShadowLayer[]`) a consumer can
//     render at rest-truth and evolve dynamically — height, tilt, or another
//     consumer value — with identity meaning "exactly the DOM".
//
// Everything below is string parsing, a resolved per-corner clamp, a DOM
// walk, and one signed-distance formula. It does not decide how a consumer
// draws the result.

export interface SurfaceShadowLayer {
  /** Horizontal offset, CSS px (positive = right, in DOM screen space). */
  x: number
  /** Vertical offset, CSS px (positive = DOWN — DOM screen space, not world). */
  y: number
  /** CSS blur radius, px. The Gaussian's σ is blur/2 (spec). */
  blur: number
  /** Spread, px — expands (or, negative, shrinks) the shadow rect. */
  spread: number
  /** sRGB 0–1 plus alpha, exactly as the page composites it. */
  color: [number, number, number, number]
}

/** One element's outline on the chain, as its computed style gives it. */
export interface SurfaceOutline {
  /** CSS px. */
  width: number
  /** CSS px; a negative offset draws the outline over the box. */
  offset: number
  /** The computed `outline-style`, such as `solid` or `auto`. */
  style: string
  /** The computed `outline-color`. */
  color: string
  /** The element's own corner radii tl, tr, br, bl, CSS px, which its outline follows. */
  radii: [number, number, number, number]
}

export interface SurfaceChrome {
  /** Corner radii tl, tr, br, bl — CSS px in the surface's own coordinate. */
  radii: [number, number, number, number]
  /** Outer box-shadow layers, first = topmost, `inset` layers excluded. */
  shadow: SurfaceShadowLayer[]
  /** The outlines on the chain, outermost element first. */
  outlines: SurfaceOutline[]
  /** How far outlines and outer shadows reach past the box, CSS px. */
  outset: number
  /** The alpha of the backgrounds that paint over the outer shadow at the box's antialiased edge: the casting element's and those inside it on the chain, a background image counted opaque. */
  boxAlpha: number
  /**
   * True when the capture carries the rounded corners: no element on the
   * chain above the one whose radii these are paints inside the box, so the
   * capture's alpha outside each arc is the page's own antialiasing.
   */
  cornersCarried: boolean
}

export const EMPTY_CHROME: SurfaceChrome = {
  radii: [0, 0, 0, 0],
  shadow: [],
  outlines: [],
  outset: 0,
  boxAlpha: 0,
  cornersCarried: false,
}

// ── box-shadow ───────────────────────────────────────────────────────────

/** Split on commas that are not inside parentheses — `rgba(a, b, …)` safe. */
function splitLayers(text: string): string[] {
  const out: string[] = []
  let depth = 0
  let start = 0
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (ch === '(') depth++
    else if (ch === ')') depth--
    else if (ch === ',' && depth === 0) {
      out.push(text.slice(start, i))
      start = i + 1
    }
  }
  out.push(text.slice(start))
  return out.map((s) => s.trim()).filter(Boolean)
}

function parseColor(token: string): [number, number, number, number] | null {
  // Computed style serializes sRGB colors as rgb()/rgba(); authored strings
  // may also hand us hex. Wider-gamut serializations (oklch, color(srgb …))
  // are not worth a color library here — the caller skips the layer.
  const fn = /^rgba?\(([^)]+)\)$/.exec(token)
  if (fn) {
    const parts = fn[1]!.split(/[,/]/).map((s) => s.trim()).filter(Boolean)
    if (parts.length < 3) return null
    const num = (s: string, scale: number) =>
      s.endsWith('%') ? parseFloat(s) / 100 : parseFloat(s) / scale
    const r = num(parts[0]!, 255)
    const g = num(parts[1]!, 255)
    const b = num(parts[2]!, 255)
    const a = parts[3] === undefined ? 1 : num(parts[3], 1)
    if ([r, g, b, a].some((v) => Number.isNaN(v))) return null
    return [r, g, b, a]
  }
  const hex = /^#([0-9a-f]{3,8})$/i.exec(token)
  if (hex) {
    let h = hex[1]!
    if (h.length === 3 || h.length === 4) h = [...h].map((c) => c + c).join('')
    if (h.length !== 6 && h.length !== 8) return null
    const v = (i: number) => parseInt(h.slice(i, i + 2), 16) / 255
    return [v(0), v(2), v(4), h.length === 8 ? v(6) : 1]
  }
  return null
}

/**
 * Parse a `box-shadow` value (computed or authored form) into layers.
 *
 * `inset` layers are dropped on purpose: an inset shadow paints INSIDE the
 * border box, so it is already in the rasterized texture — rendering it again
 * would double it. Layers whose color can't be read (exotic color-space
 * serializations) are dropped too, with a warning, rather than guessed at.
 */
export function parseBoxShadow(text: string): SurfaceShadowLayer[] {
  if (!text || text === 'none') return []
  const layers: SurfaceShadowLayer[] = []
  for (const seg of splitLayers(text)) {
    const tokens = seg.split(/\s+(?![^(]*\))/).filter(Boolean)
    if (tokens.some((t) => t === 'inset')) continue
    const lengths: number[] = []
    let color: [number, number, number, number] | null = null
    let badColor = false
    for (const t of tokens) {
      if (/^-?[\d.]+(px)?$/.test(t)) lengths.push(parseFloat(t))
      else {
        const c = parseColor(t)
        if (c) color = c
        else badColor = true
      }
    }
    if (lengths.length < 2) continue
    if (!color) {
      if (badColor) {
        console.warn(`[munari] parseBoxShadow: unreadable color in "${seg}" — layer skipped.`)
        continue
      }
      // No color token at all means currentColor; without an element to
      // resolve it against, black is the CSS initial ink.
      color = [0, 0, 0, 1]
    }
    layers.push({
      x: lengths[0]!,
      y: lengths[1]!,
      blur: Math.max(lengths[2] ?? 0, 0),
      spread: lengths[3] ?? 0,
      color,
    })
  }
  return layers
}

// ── border-radius ────────────────────────────────────────────────────────

function radiusPx(value: string, basis: number): number {
  // Per-corner computed values are "Npx", "N%", or two-value "x y" for
  // elliptical corners — we take the first component (documented: elliptical
  // corners are approximated by their x radius).
  const first = value.split(/\s+/)[0] ?? '0'
  if (first.endsWith('%')) return (parseFloat(first) / 100) * basis
  return parseFloat(first) || 0
}

/**
 * Resolve per-corner computed values against a box, clamped by the CSS
 * overlap rule (when adjacent radii would exceed a side, all radii scale by
 * the worst-case factor — the same reduction the browser paints with).
 * Pure, so the clamp math is testable without a layout engine.
 */
export function resolveRadii(
  values: [string, string, string, string],
  w: number,
  h: number,
): [number, number, number, number] {
  if (w <= 0 || h <= 0) return [0, 0, 0, 0]
  const basis = Math.min(w, h)
  const tl = radiusPx(values[0], basis)
  const tr = radiusPx(values[1], basis)
  const br = radiusPx(values[2], basis)
  const bl = radiusPx(values[3], basis)
  const f = Math.min(
    1,
    w / Math.max(tl + tr, 1e-6),
    h / Math.max(tr + br, 1e-6),
    w / Math.max(br + bl, 1e-6),
    h / Math.max(bl + tl, 1e-6),
  )
  return [tl * f, tr * f, br * f, bl * f]
}

/**
 * Read an element's per-corner radii, resolved to px against its own box.
 * Not exported — purely an internal step of `measureSurfaceChrome`, a
 * visibility trim, not a behavior change.
 */
function readRadii(el: HTMLElement): [number, number, number, number] {
  const cs = getComputedStyle(el)
  return resolveRadii(
    [
      cs.borderTopLeftRadius,
      cs.borderTopRightRadius,
      cs.borderBottomRightRadius,
      cs.borderBottomLeftRadius,
    ],
    el.offsetWidth,
    el.offsetHeight,
  )
}

// ── measurement ──────────────────────────────────────────────────────────

/** A computed length in CSS px; 0 where the style holds none. */
const cssPx = (value: string) => Number.parseFloat(value) || 0

/**
 * Measure the chrome of a drawn subtree: walk from the drawn root down a
 * single-element-child chain (a mounted component's own root can sit a few
 * containers deep) and take radii from the first element that has any,
 * shadow from the first that casts one.
 *
 * The walk stops where the chain branches: a root holding several children
 * side by side is a composite, not a single rounded thing, and gets no
 * chrome. It also stops at a descendant whose layout box differs from the
 * root's: the mask and cast shadow are drawn at the root's box, so a smaller
 * element's radius would round corners that element does not have. A 340 px
 * form with 12 px corners in a 760 px /gpu Surface had its left corners cut
 * up to 3 levels below the page's antialiasing, and a mask at the empty right
 * edge (gate:handoff-fidelity, 2026-12-06).
 *
 * The outset is the farthest any element on the chain paints outside the
 * box: an outline's width plus its offset, a shadow's offset, spread and
 * blur, and an outside list marker's width past the padding before it. A blur
 * reaches 1.5 times its radius, three standard deviations of the Gaussian the
 * CSS spec names (half the radius).
 */
export function measureSurfaceChrome(root: HTMLElement): SurfaceChrome {
  let radii: [number, number, number, number] | null = null
  let shadow: SurfaceShadowLayer[] | null = null
  const outlines: SurfaceOutline[] = []
  let outset = 0
  let boxAlpha = 0
  let cornersCarried = false
  let paintedAbove = false
  for (const el of sameSizeChain(root)) {
    const style = getComputedStyle(el)
    const r = readRadii(el)
    if (!radii && r.some(Boolean)) {
      radii = r
      cornersCarried = !paintedAbove
    }
    if (!radii) paintedAbove ||= paintsInsideBox(style)
    const layers = parseBoxShadow(style.boxShadow)
    if (!shadow && layers.length) shadow = layers
    if (shadow) boxAlpha = 1 - (1 - boxAlpha) * (1 - backgroundAlpha(style))
    for (const l of layers) outset = Math.max(outset, 1.5 * l.blur + l.spread + Math.max(Math.abs(l.x), Math.abs(l.y)))
    outset = Math.max(outset, markerOverhang(el, style))
    if (style.outlineStyle !== 'none') {
      const outline = { width: cssPx(style.outlineWidth), offset: cssPx(style.outlineOffset), style: style.outlineStyle, color: style.outlineColor, radii: r }
      outset = Math.max(outset, outline.width + outline.offset)
      if (outline.width > 0) outlines.push(outline)
    }
  }
  if (!radii && !shadow && !outset) return EMPTY_CHROME
  return { radii: radii ?? [0, 0, 0, 0], shadow: shadow ?? [], outlines, outset, boxAlpha, cornersCarried }
}

// ── list markers ─────────────────────────────────────────────────────────

/**
 * How far an outside list marker paints before `el`'s border box, in CSS px.
 * The marker's computed width is its used width. Chrome ends an outside
 * marker at the start of the line, so the part wider than the padding and
 * border before the line hangs outside the box: 16.7 px for "2. " in 15 px
 * sans-serif, and its ink started 16.5 px before the box (Chrome 159, m2,
 * 2026-12-12).
 */
function markerOverhang(el: HTMLElement, style: CSSStyleDeclaration): number {
  if (!style.display.split(' ').includes('list-item') || style.listStylePosition !== 'outside') return 0
  const width = cssPx(getComputedStyle(el, '::marker').width)
  return Math.max(0, width - cssPx(style.paddingInlineStart) - cssPx(style.borderInlineStartWidth))
}

/** A colour this module cannot read counts as opaque. */
const colorAlpha = (value: string) => (value === '' || value === 'transparent' ? 0 : parseColor(value)?.[3] ?? 1)

const backgroundAlpha = ({ backgroundImage, backgroundColor }: CSSStyleDeclaration) =>
  backgroundImage !== 'none' && backgroundImage !== '' ? 1 : colorAlpha(backgroundColor)

/**
 * Does a square element paint anything inside its box? A background, a
 * visible border or an inset shadow there fills the corners a rounded
 * descendant leaves clear, so the capture is opaque outside its arcs.
 * A colour this module cannot read counts as painted.
 */
function paintsInsideBox(style: CSSStyleDeclaration): boolean {
  if (backgroundAlpha(style) > 0) return true
  if (/\binset\b/.test(style.boxShadow)) return true
  const sides = ['Top', 'Right', 'Bottom', 'Left'] as const
  return sides.some((side) => {
    const width = cssPx(style.getPropertyValue(`border-${side.toLowerCase()}-width`))
    const lineStyle = style.getPropertyValue(`border-${side.toLowerCase()}-style`)
    const color = style.getPropertyValue(`border-${side.toLowerCase()}-color`)
    return width > 0 && lineStyle !== 'none' && lineStyle !== 'hidden' && colorAlpha(color) > 0
  })
}

/** The drawn root and its single element children while each fills the root's box, at most five deep. */
function* sameSizeChain(root: HTMLElement): Generator<HTMLElement> {
  let el: HTMLElement | null = root
  for (let depth = 0; el && depth < 5; depth++) {
    if (el.offsetWidth !== root.offsetWidth || el.offsetHeight !== root.offsetHeight) return
    yield el
    const only: Element | null = el.childElementCount === 1 ? el.firstElementChild : null
    el = only instanceof HTMLElement ? only : null
  }
}

// An outline outside the border box of an element that fills the Surface is
// cut from the capture (platform.md #9). Where a path draws no pad, the page
// shows a ring the scene does not (decisions.md #90). The candidates figure's
// 1px outline failed the dissolve landing in gate:handoff-fidelity until it
// was inset (2026-12-05). The /gpu Surface measures its wrapper, so the
// content's outline sits one element down the chain the radii walk follows.
const outlineWarned = new WeakSet<HTMLElement>()

/**
 * Warns once per element when an element that fills `root` paints its outline outside its
 * border box. Call it where a Surface draws no pad, behind a literal
 * `process.env.NODE_ENV !== 'production'` check so a production bundle drops it.
 */
export function warnOutlineOutside(root: HTMLElement): void {
  for (const el of sameSizeChain(root)) {
    if (outlineWarned.has(el)) continue
    const style = getComputedStyle(el)
    if (style.outlineStyle === 'none') continue
    const outside = cssPx(style.outlineWidth) + cssPx(style.outlineOffset)
    if (!(outside > 0)) continue
    outlineWarned.add(el)
    console.warn(
      `[munari] An element that fills a Surface paints its outline ${outside}px outside its border box, where this Surface draws no pad. Inset it with outline-offset: -${style.outlineWidth}. See docs/authoring.md and decisions.md #90.`,
      el,
    )
  }
}

/** Value equality on radii, shadow layers and outlines — the "did anything change" gate a paintCount-keyed re-measure needs to drop a no-op update. */
export function chromeEquals(a: SurfaceChrome, b: SurfaceChrome): boolean {
  for (let i = 0; i < 4; i++) if (a.radii[i] !== b.radii[i]) return false
  if (JSON.stringify(a.outlines) !== JSON.stringify(b.outlines)) return false
  if (a.outset !== b.outset || a.boxAlpha !== b.boxAlpha || a.cornersCarried !== b.cornersCarried) return false
  if (a.shadow.length !== b.shadow.length) return false
  for (let i = 0; i < a.shadow.length; i++) {
    const s = a.shadow[i]!
    const t = b.shadow[i]!
    if (s.x !== t.x || s.y !== t.y || s.blur !== t.blur || s.spread !== t.spread) return false
    for (let c = 0; c < 4; c++) if (s.color[c] !== t.color[c]) return false
  }
  return true
}

// ── the mask ─────────────────────────────────────────────────────────────

/**
 * Signed distance from a UV point to the surface's rounded-rect edge, in CSS
 * px — negative inside. `radii` order is tl, tr, br, bl; `v = 1` is the TOP
 * of the content (CanvasTexture flipY), which is why +y picks the top pair.
 * The binding's TSL `surfaceRadiusDistance` (behind the exported
 * `surfaceRadiusMask`) computes the same distance, so a ray and a fragment
 * agree about where the corner ends.
 */
export function surfaceRadiusSd(
  u: number,
  v: number,
  width: number,
  height: number,
  radii: [number, number, number, number],
): number {
  const px = (u - 0.5) * width
  const py = (v - 0.5) * height
  const r = px < 0 ? (py > 0 ? radii[0] : radii[3]) : py > 0 ? radii[1] : radii[2]
  const dx = Math.abs(px) - width / 2 + r
  const dy = Math.abs(py) - height / 2 + r
  const ox = Math.max(dx, 0)
  const oy = Math.max(dy, 0)
  return Math.min(Math.max(dx, dy), 0) + Math.hypot(ox, oy) - r
}
