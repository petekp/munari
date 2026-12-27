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

import { keepLoading, lazyModule } from '../loading/lazyModule'
import type { ChainAnimationReach, ChainElement } from './animationReach'
import { parseBoxShadow, parseColor, shadowReach, type SurfaceShadowLayer } from './boxShadow'

export { parseBoxShadow, type SurfaceShadowLayer } from './boxShadow'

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
  /** How far outlines and outer shadows reach past the box, CSS px, now or at any keyframe of an animation or transition running on them. */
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
function readRadii(el: HTMLElement, style: CSSStyleDeclaration): [number, number, number, number] {
  return resolveRadii(
    [
      style.borderTopLeftRadius,
      style.borderTopRightRadius,
      style.borderBottomRightRadius,
      style.borderBottomLeftRadius,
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
 * CSS spec names (half the radius). It also covers every value an animation
 * or transition running on a shadow or outline will reach, so a pad sized
 * from it holds the ink through the motion (`animationReach.ts`,
 * decisions.md #97). While one runs, the outset keeps at least
 * `previous.outset`: a transition reversed partway restarts from its current
 * value, and a pad that shrank there would hold the paint mid-motion. Until
 * `animationReach.ts` has loaded, the outset covers the keyframes alone.
 */
export function measureSurfaceChrome(root: HTMLElement, previous?: SurfaceChrome): SurfaceChrome {
  let radii: [number, number, number, number] | null = null
  let shadow: SurfaceShadowLayer[] | null = null
  const outlines: SurfaceOutline[] = []
  let outset = 0
  let boxAlpha = 0
  let cornersCarried = false
  let paintedAbove = false
  const chain = [...sameSizeChain(root)].map((el) => ({ el, style: getComputedStyle(el) }))
  const animated = animationReach(chain)
  for (const { el, style } of chain) {
    const r = readRadii(el, style)
    if (!radii && r.some(Boolean)) {
      radii = r
      cornersCarried = !paintedAbove
    }
    if (!radii) paintedAbove ||= paintsInsideBox(style)
    const layers = parseBoxShadow(style.boxShadow)
    if (!shadow && layers.length) shadow = layers
    if (shadow) boxAlpha = 1 - (1 - boxAlpha) * (1 - backgroundAlpha(style))
    outset = Math.max(outset, shadowReach(layers), markerOverhang(el, style))
    if (style.outlineStyle !== 'none') {
      const outline = { width: cssPx(style.outlineWidth), offset: cssPx(style.outlineOffset), style: style.outlineStyle, color: style.outlineColor, radii: r }
      outset = Math.max(outset, outline.width + outline.offset)
      if (outline.width > 0) outlines.push(outline)
    }
  }
  outset = Math.max(outset, animated.reach, animated.moving ? previous?.outset ?? 0 : 0)
  if (outset > 0) loadAnimationReach()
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

// ── running animations ───────────────────────────────────────────────────

/**
 * `animationReach.ts` loads on the first measurement of ink outside the box,
 * or of an animation on the chain or an ancestor, which may animate a custom
 * property the chain's shadow reads. A page whose Surfaces have neither
 * never fetches it, and a card with a shadow at rest has it loaded before
 * its first hover. A failed download is tried again until it arrives.
 */
const animationCode = lazyModule(() => import('./animationReach'), 'the animation code could not load, so a running animation can paint outside the space a Surface keeps for it.')
let loadedReach: ((chain: readonly ChainElement[]) => ChainAnimationReach) | null = null
let reachRequested = false

function loadAnimationReach(): void {
  if (reachRequested) return
  reachRequested = true
  keepLoading(animationCode, ({ chainAnimationReach }) => { loadedReach = chainAnimationReach })
}

function animationReach(chain: readonly ChainElement[]): ChainAnimationReach {
  if (loadedReach) return loadedReach(chain)
  for (let el = chain[0]?.el.parentElement; el && !reachRequested; el = el.parentElement) if (el.getAnimations?.().length) loadAnimationReach()
  let reach = 0
  for (const { el, style } of chain) reach = Math.max(reach, keyframeReach(el, style))
  return { reach, moving: false }
}

/**
 * How far the box-shadow and outline keyframes of the animations and
 * transitions running on `el` reach past its box, read before
 * `animationReach.ts` has loaded. Outline width and offset take their
 * largest values separately, since each property's transition is its own
 * animation.
 */
function keyframeReach(el: HTMLElement, style: CSSStyleDeclaration): number {
  let shadow = 0
  let width = cssPx(style.outlineWidth)
  let offset = cssPx(style.outlineOffset)
  let outlined = style.outlineStyle !== 'none'
  let outlineAnimated = false
  for (const animation of el.getAnimations?.() ?? []) {
    const effect = animation.effect
    if (animation.playState === 'finished' || !(effect instanceof KeyframeEffect)) continue
    loadAnimationReach()
    for (const frame of effect.getKeyframes()) {
      if (frame.boxShadow != null) shadow = Math.max(shadow, shadowReach(parseBoxShadow(String(frame.boxShadow))))
      if (frame.outlineWidth != null) width = Math.max(width, cssPx(String(frame.outlineWidth)))
      if (frame.outlineOffset != null) offset = Math.max(offset, cssPx(String(frame.outlineOffset)))
      if (frame.outlineStyle != null && String(frame.outlineStyle) !== 'none') outlined = true
      outlineAnimated ||= frame.outlineWidth != null || frame.outlineOffset != null || frame.outlineStyle != null
    }
  }
  return Math.max(shadow, outlineAnimated && outlined ? width + offset : 0)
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
