// The phase law — where a Surface has to sit for the texels it already has
// to land on the display's pixels.
//
// The third budget in `sharpness = supply × phase × transfer`, and the
// one nothing else can pay for. `texelDemand` answers how MANY texels a
// Surface needs; this answers where those texels must arrive. Get the count
// exactly right and put the Surface a third of a pixel off the grid, and
// every texel in it is read across two — one bilinear tap of blur,
// applied uniformly, to type that was rasterized to be read. More
// density does not help: the extra texels land off-grid too.
//
// A Surface texture is a capture of its own box, so the texture's texel
// grid is the Surface's pixel grid. That is what makes this a single
// correction to a single object rather than a per-glyph problem: the
// parts inside the Surface are at fractional positions too, and that is
// correct and must stay — a part's fraction is baked into the capture
// and its UV rect is `part / Surface` exactly, so it asks for precisely the
// texels it was drawn into. One grid per Surface, not one per word.
//
// Two corrections come out of that, and both are needed. Pinning the
// top-left corner to an integer device pixel fixes where the grid
// STARTS; pinning the projected footprint to the texture's exact texel
// count fixes its pitch, because a Surface 514 CSS px wide magnified by
// 1.114 does not cover an integer number of device pixels and the phase
// drifts across its own width even with the corner nailed down.
//
// The corner is the box's own top-left, rounded half up, because that is
// where a capture puts its content and where the page paints a box: Chrome
// snaps a box's paint offset to the nearest device pixel and lays its
// content out from there. Anchoring the corrected footprint at its centre
// instead lands one device row off whenever the box covers a fractional
// number of device pixels. Measured 2026-12-04 in headless Chrome 159 at
// device scale 2: a form 111.75 CSS px tall, 0.25 px below a whole pixel,
// differed from its page pixels in 8,110 pixels with the centre anchor and
// in none with the top-left anchor.
//
// This is presentation, not physics. It moves a Surface's corner by up to
// half a pixel from where its own trajectory says it is, and lies about its
// size by at most half a texel in each direction — the trade is not a
// close one, because half a pixel of displacement is invisible and half
// a pixel of blur is what gets reported. Consumers apply it where the
// pose is CONSUMED and leave the source trajectory exact.
//
// The kernel owns the correction; the consumer owns WHEN it applies.
// Deciding a Surface is at rest is the consumer's judgement. A quantized
// position on a moving Surface is just a way to make it move in
// steps.

/** What the snap needs to know about a Surface and its display. */
export interface PixelGridInput {
  /** Surface centre on its plane, world units (= CSS px at z = 0). */
  x: number
  y: number
  /** The Surface's CSS size — the box its texture was captured from. */
  width: number
  height: number
  /**
   * How much bigger the Surface's plane projects than z = 0:
   * `planeScale(camZ, z)`. Exactly 1 for a Surface on the page plane.
   */
  mag: number
  /** The viewport, CSS px. */
  viewW: number
  viewH: number
  /**
   * Where the viewport's top-left sits on the page, CSS px: a canvas's
   * client rect. 0, the default, for a viewport that starts on a whole
   * device pixel, such as the window.
   */
  viewLeft?: number
  viewTop?: number
  /** The display's device pixel ratio. */
  dpr: number
  /**
   * The texture's real texel count, both axes — the backing store's own
   * `width`/`height`, not a number computed from `width * density`.
   *
   * They are not the same number and the difference is a whole texel. The
   * capture rounds its BOX to an integer before it cuts the store, so the
   * store is `round(round(size) * density)` while the obvious guess is
   * `round(size * density)` — and at density 2 those differ whenever the
   * size's fraction falls in [0.25, 0.75), which is half of all fractional
   * sizes. The band in `storeForBox` can also hold an older store forward,
   * and then no formula recovers the count at all.
   *
   * Getting it wrong is invisible in the obvious place and visible in the
   * worst one: the corner still lands on the grid, and the phase then ramps
   * to a full device pixel at the far edge. Measured 2026-09-11 on a card
   * 515 x 157.617 CSS px at density 2 — store 316 texels, guess 315 — the
   * capture's own rules land one device row low by the divider and two by
   * the footer, while the card's frame stays put. Width was integral, so
   * only the vertical drifted, which is what made it read as "the text
   * moved and the checkbox stroke changed weight" rather than as blur.
   */
  texelsX: number
  texelsY: number
}

/** The correction, in the two units the caller applies it in. */
export interface PixelGridSnap {
  /** World-unit offsets to ADD to the Surface's centre. */
  dx: number
  dy: number
  /** Multipliers on the Surface's rendered size, ~1 ± half a texel. */
  sx: number
  sy: number
}

// Chrome places boxes in layout units of 1/64 CSS px (LayoutUnit's six
// fractional bits), so at a whole device scale a page position is a multiple
// of 1/64 device px. A corner computed through a camera projection arrives
// with float error instead, and a corner exactly half a pixel off the grid
// then rounds either way. Measured 2026-12-05 in headless Chrome 159 at 1x:
// a root Surface half a pixel below a canvas half a pixel down drew one row
// above the page.
const LAYOUT_UNITS_PER_PX = 64

/** Rounds a page position after putting it back on the layout-unit grid. */
function roundLayout(v: number): number {
  return Math.round(Math.round(v * LAYOUT_UNITS_PER_PX) / LAYOUT_UNITS_PER_PX)
}

/** `-0` is a delta a caller would otherwise have to handle. */
function noNegZero(v: number): number {
  return v === 0 ? 0 : v
}

/**
 * The offset that moves a translation of `translation` CSS px onto whole
 * device pixels. A page slot under translated ancestors carries it, so its
 * layer composites on the grid the scene draws on, and a scene that places a
 * mesh at the page's translation adds the same offset to stand where the
 * page shows it.
 */
export function deviceGridOffset(translation: number, dpr: number): number {
  return noNegZero((Math.round(translation * dpr) - translation * dpr) / dpr)
}

/**
 * Where this Surface has to be drawn for its texels to land on device pixels.
 *
 * The returned correction is at FULL strength: it assumes the caller has
 * already decided this Surface is somewhere a reader can stop. Blend it
 * yourself — `x + snap.dx * w`, `scale.x = 1 + w * (snap.sx - 1)` — so
 * that a Surface in motion follows its trajectory without stepping.
 *
 * A degenerate Surface (zero or negative width or height) has no grid to be
 * on and gets an identity correction rather than a NaN.
 */
export function pixelGridSnap(input: PixelGridInput): PixelGridSnap {
  const { x, y, width, height, viewW, viewH } = input
  const dpr = Math.max(1e-6, input.dpr)
  const mag = Math.max(1e-6, input.mag)

  // The store's own count, as given. Rounded only to absorb a caller that
  // hands over a float; never recomputed from the box, for the reason on
  // `texelsX`.
  const tw = Math.round(input.texelsX)
  const th = Math.round(input.texelsY)

  // Pitch: cover exactly tw × th device pixels with tw × th texels.
  const sx = width > 0 && tw > 0 ? tw / (width * mag * dpr) : 1
  const sy = height > 0 && th > 0 ? th / (height * mag * dpr) : 1

  // Start: the box's own top-left, in device px, onto the integer grid. The
  // box covers `tw / sx` device px, and the corrected footprint then starts
  // at the rounded corner, so its centre moves by the corner's rounding plus
  // half the footprint's change. World y runs up and screen y runs down, so
  // the two corrections are written out with opposite signs rather than one
  // being negated.
  const left = (viewW / 2 + x * mag) * dpr - tw / sx / 2
  const top = (viewH / 2 - y * mag) * dpr - th / sy / 2
  // The page rounds the box's corner on its own grid, and the browser draws
  // the canvas from the device pixel nearest the canvas's corner, so the
  // corner is rounded on the page and the canvas's rounding taken back off.
  const onPage = (at: number, origin = 0) => roundLayout(origin * dpr + at) - roundLayout(origin * dpr)

  return {
    dx: noNegZero((onPage(left, input.viewLeft) - left + (tw - tw / sx) / 2) / (dpr * mag)),
    dy: noNegZero((top - onPage(top, input.viewTop) - (th - th / sy) / 2) / (dpr * mag)),
    sx,
    sy,
  }
}
