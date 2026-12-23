// capture-engines — one set of laws, run against each engine's REAL
// rasterizer (instruments/ charter: measurement is maintained
// infrastructure).
//
// The paint conformance suite runs these same laws against a fake
// rasterizer, which proves the shared helper's arithmetic and nothing
// about pixels. What only a browser can answer: does the installed engine
// actually put the subtree's colors in the canvas, does it stay silent
// while the subtree is still, and does it answer a burst of mutations with
// one raster rather than one per mutation.
//
// The fault this exists for, 2026-09-10: the snapDOM engine's coalescing
// and its change observer are its own code, and a fake rasterizer that
// resolves in a microtask cannot distinguish "coalesced" from "the
// rasterizer was too fast to overlap". A real raster takes milliseconds,
// so a burst either collapses here or it does not.
import {
  captureEngine,
  createDomTextureSource,
  holdMotion,
  matchMotion,
  paintStats,
  releaseMotion,
  setCaptureEngine,
  type DomTextureSource,
} from '@munari/core'
import { snapdomCaptureEngine } from '@petepetrash/munari/snapdom'
import { resizeInMotion, settle, sleep, waitFor } from './sourceTiming'

const params = new URLSearchParams(location.search)
const requested = params.get('engine') === 'snapdom' ? 'snapdom' : 'html-in-canvas'
if (requested === 'snapdom') setCaptureEngine(snapdomCaptureEngine)

/**
 * The face the parity fixture is set in, declared by a stylesheet on ANOTHER
 * ORIGIN: a second port the runner serves, named in the query string. A
 * different port is a different origin, so the sheet refuses its `cssRules`
 * to script exactly as a hosted font sheet does and only its text can be
 * read. The runner sends the CORS header that allows that, as a font host
 * does; `run.mjs` holds the rest of the arrangement.
 *
 * That refusal is the fault this covers. Read once and same-origin only, the
 * faces a capture needs never reached the clone: snapDOM drew every glyph in
 * a fallback face while HTML-in-canvas, which draws the live DOM and needs
 * no faces of its own, drew them right (decisions.md #62). Both engines passed this gate throughout, because nothing in
 * the fixture had a face to rebuild.
 */
const GUEST_FAMILY = 'Gate Guest'
function linkGuestSheet(): void {
  const guestPort = params.get('guest')
  if (!guestPort) return
  const link = document.createElement('link')
  link.rel = 'stylesheet'
  link.href = `${location.protocol}//${location.hostname}:${guestPort}/guest.css`
  document.head.appendChild(link)
}
linkGuestSheet()

/** Whether that sheet is still opaque to script. A browser that started
 *  handing over its rules would make the fixture cover nothing, quietly. */
function guestSheetOpaque(): boolean {
  for (const sheet of document.styleSheets) {
    if (!sheet.href?.includes('/guest.css')) continue
    try {
      return sheet.cssRules.length === 0
    } catch {
      return true
    }
  }
  return false
}

const BOX: readonly [number, number] = [240, 140]
const LEFT = [255, 0, 0] as const
const RIGHT = [0, 255, 0] as const

/** Two flat halves and one mutable line: the halves are the fidelity
 *  check, the line is the change signal. Flat color on purpose — a
 *  gradient would make every tolerance a judgment call. */
function cardMarkup(): string {
  return `<div style="box-sizing:border-box;width:${BOX[0]}px;height:${BOX[1]}px;
    background:linear-gradient(to right,rgb(255,0,0) 50%,rgb(0,255,0) 50%);
    font:14px/1.45 system-ui,sans-serif;color:#000">
    <div data-stamp>at rest</div>
  </div>`
}

/**
 * One of everything a structural clone cannot inherit, because a subtree
 * that needs nothing rebuilt proves nothing about the engine that rebuilds.
 *
 * The browser paints two things the clone does not own — a form field's
 * `::after` and its `::placeholder` — and two more it cannot reach at all:
 * a face declared on another origin, and an image's bytes. The fifth is the
 * root's own inset outline and inset shadow, which snapDOM strips from the
 * element it is given, so they survive only inside the parking frame
 * (decisions.md #97). HTML-in-canvas draws the live DOM and inherits all five. snapDOM
 * rasterizes a detached clone through an SVG image, which reaches none of
 * them, so each one is its own code and its own way to drift. All five are
 * drawn at sizes a glyph-level difference cannot hide in.
 */
const FIELD_BOX: readonly [number, number] = [240, 200]
// Outside the captured root, as a page stylesheet is: a rule inside the root is
// cloned with it and would hide a capture that loses the placeholder's type.
document.head.insertAdjacentHTML('beforeend',
  '<style>.gate-note::placeholder{color:#6ad6a0;letter-spacing:.34em;text-transform:uppercase;font-size:9px}</style>')
function fieldMarkup(): string {
  return `<div style="box-sizing:border-box;width:${FIELD_BOX[0]}px;height:${FIELD_BOX[1]}px;
    background:#101014;padding:12px;font:14px/1.4 monospace;color:#e8e8e8;
    outline:3px solid #e0452a;outline-offset:-3px;box-shadow:inset 0 0 0 7px #2a6fe0">
    <style>
      .gate-guest{margin:0 0 10px;font:900 34px/1.05 '${GUEST_FAMILY}',monospace;color:#f2e8d5}
      .gate-box{appearance:none;margin:0;width:22px;height:22px;border:2px solid #888;
        background:#e0452a;position:relative}
      .gate-box::before{content:'';position:absolute;inset:4px;background:rgba(0,0,0,.5)}
      .gate-box:checked::after{content:'';position:absolute;left:6px;top:1px;width:6px;height:12px;
        border:solid #101014;border-width:0 3px 3px 0;transform:rotate(43deg)}
      .gate-note{display:block;margin-top:12px;width:200px;background:transparent;border:0;
        border-bottom:1px solid #555;color:#e8e8e8;font:14px monospace}
      .gate-mark{display:block;margin-top:14px;width:48px;height:48px}
    </style>
    <p class="gate-guest">Rag</p>
    <input class="gate-box" type="checkbox" checked>
    <input class="gate-note" placeholder="add note">
    <img class="gate-mark" src="/mark.png" alt="">
  </div>`
}

/** Read one pixel out of the source's own canvas — the pixels a texture
 *  upload would take, not a re-render of the DOM. */
function samplePixel(
  source: DomTextureSource,
  fractionX: number,
  fractionY: number,
): [number, number, number, number] {
  const ctx = source.canvas.getContext('2d')
  if (!ctx) throw new Error('source canvas has no 2D context')
  const x = Math.round(source.canvas.width * fractionX)
  const y = Math.round(source.canvas.height * fractionY)
  const d = ctx.getImageData(x, y, 1, 1).data
  return [d[0]!, d[1]!, d[2]!, d[3]!]
}

const channelError = (got: readonly number[], want: readonly number[]) =>
  Math.max(...want.map((w, i) => Math.abs(got[i]! - w)))

interface EngineReport {
  engine: string
  native: boolean
  /** Worst per-channel error against the CSS colors, both halves. */
  fidelityError: number
  leftPixel: number[]
  rightPixel: number[]
  /** paintCount delta across a still window — the economy, per engine. */
  idleDelta: number
  idleWindowMs: number
  /** Paints answering one burst of 8 synchronous mutations. */
  burstMutations: number
  burstPaints: number
  /** The host paints nothing at birth, and setHostPainted round-trips. */
  hiddenAtBirth: boolean
  paintedWhenAsked: boolean
  hiddenWhenUnasked: boolean
  /** The parking law: fixed, at the origin or wholly left of the viewport, its own box, no pointer events. */
  parking: { position: string; left: string; top: string; pointerEvents: string; box: number[] }
  /** After setSize, the receipt names the new box. */
  resizedBox: number[]
  resizedReceipt: number[] | null
  /** The store under the resized box's first paint, which the band keeps,
   *  and right after `resettle()`, which is exact. */
  movingStore: number[]
  settledStore: number[]
  errors: number
  lastError?: string
}

/** True when the host contributes no pixels, whichever property the
 *  engine chose to hide it with (canvas: visibility, container: opacity). */
function hostPaintsNothing(host: HTMLElement): boolean {
  const s = getComputedStyle(host)
  return s.visibility === 'hidden' || Number(s.opacity) === 0
}

async function run(): Promise<EngineReport> {
  // Live, because the burst below is a mutation nobody's input caused, and
  // the law under test is how many rasters answer it — a source that is not
  // live answers with none, by design (decisions.md #60).
  const source = createDomTextureSource(cardMarkup(), BOX[0], BOX[1], {
    label: 'engine-card',
    live: true,
  })
  try {
    const host = source.host
    const hiddenAtBirth = hostPaintsNothing(host)
    const parked = getComputedStyle(host)
    const hostBox = host.getBoundingClientRect()
    const parking = {
      position: parked.position,
      left: parked.left,
      top: parked.top,
      pointerEvents: parked.pointerEvents,
      box: [hostBox.width, hostBox.height],
    }

    await waitFor(() => source.painted(), 15_000, 'first paint')
    await document.fonts.ready
    await settle(source)

    const leftPixel = samplePixel(source, 0.25, 0.75)
    const rightPixel = samplePixel(source, 0.75, 0.75)
    const fidelityError = Math.max(
      channelError(leftPixel, LEFT),
      channelError(rightPixel, RIGHT),
    )

    source.setHostPainted(true)
    const paintedWhenAsked = !hostPaintsNothing(host)
    source.setHostPainted(false)
    const hiddenWhenUnasked = hostPaintsNothing(host)

    const idleWindowMs = 2000
    const idleBefore = source.paintCount()
    await sleep(idleWindowMs)
    const idleDelta = source.paintCount() - idleBefore

    // One task, eight mutations. An engine that rasters per mutation shows
    // up here and nowhere else.
    const burstMutations = 8
    const burstBefore = source.paintCount()
    const stamp = source.element.querySelector('[data-stamp]')!
    for (let i = 0; i < burstMutations; i++) stamp.textContent = `burst ${i}`
    await waitFor(() => source.paintCount() > burstBefore, 10_000, 'a paint answering the burst')
    await settle(source)
    const burstPaints = source.paintCount() - burstBefore

    const resizedBox = [BOX[0] * 2, BOX[1]] as const
    // Motion is approximate, rest is exact: the band survives a resize and
    // must not survive the settle. `resettle` cuts synchronously, so the
    // store read straight after it is its cut and not the settle timer's.
    const { receipt, movingStore } = await resizeInMotion(
      source,
      [resizedBox[0] - 1, resizedBox[1]],
      resizedBox,
      (painted) => ({ receipt: painted, movingStore: [source.canvas.width, source.canvas.height] }),
    )
    source.resettle()
    const settledStore = [source.canvas.width, source.canvas.height]
    await settle(source)

    const stats = paintStats().find((s) => s.label === 'engine-card')
    return {
      engine: captureEngine().name,
      native: captureEngine().native,
      fidelityError,
      leftPixel,
      rightPixel,
      idleDelta,
      idleWindowMs,
      burstMutations,
      burstPaints,
      hiddenAtBirth,
      paintedWhenAsked,
      hiddenWhenUnasked,
      parking,
      resizedBox: [...resizedBox],
      resizedReceipt: [...receipt.paintedSize],
      movingStore,
      settledStore,
      errors: stats?.errors ?? 0,
      lastError: stats?.lastError,
    }
  } finally {
    source.dispose()
  }
}

async function nativeRaster(fault: 'none' | 'transform-x' | 'transform-y' | 'clear') {
  const source = createDomTextureSource(
    '<div style="width:80px;height:40px"><div data-block style="width:80px;height:40px;display:grid;grid-template-columns:40px 40px;grid-template-rows:20px 20px"><div style="background:red"></div><div style="background:lime"></div><div style="background:blue"></div><div style="background:yellow"></div></div></div>',
    80, 40, { scale: 2 },
  )
  const context = source.canvas.getContext('2d')!
  const setTransform = context.setTransform.bind(context)
  const clearRect = context.clearRect.bind(context)
  try {
    // Force the two former failure modes through the real native raster.
    if (fault === 'transform-x') context.setTransform = () => setTransform(2, 0, 0, 1, 0, 0)
    if (fault === 'transform-y') context.setTransform = () => setTransform(1, 0, 0, 2, 0, 0)
    if (fault === 'clear') context.clearRect = () => clearRect(0, 0, 80, 40)
    await waitFor(() => source.painted(), 10_000, 'native raster at double density')
    const fidelity = Math.max(
      channelError(samplePixel(source, 0.25, 0.25), [255, 0, 0, 255]),
      channelError(samplePixel(source, 0.75, 0.25), [0, 255, 0, 255]),
      channelError(samplePixel(source, 0.25, 0.75), [0, 0, 255, 255]),
      channelError(samplePixel(source, 0.75, 0.75), [255, 255, 0, 255]),
    )
    const before = source.paintCount()
    source.element.querySelector('[data-block]')!.remove()
    source.repaint()
    await waitFor(() => source.paintCount() > before, 10_000, 'transparent native repaint')
    const unclearedAlpha = samplePixel(source, 0.75, 0.75)[3]
    return { fault, fidelity, unclearedAlpha }
  } finally {
    context.setTransform = setTransform
    context.clearRect = clearRect
    source.dispose()
  }
}

async function mixedMotion() {
  const style = document.createElement('style')
  style.textContent = '.gate-motion-pair{width:80px;height:20px;animation:gate-pair-travel 4s linear infinite;transition:opacity 2s linear}@keyframes gate-pair-travel{from{transform:translateX(0)}to{transform:translateX(120px)}}'
  const original = document.createElement('div')
  original.className = 'gate-motion-pair'
  let copy: HTMLElement | null = null
  let held: Animation[] = []
  const describe = (animation: Animation) => ({
    kind: animation instanceof CSSAnimation ? 'keyframe' : animation instanceof CSSTransition ? 'transition' : 'other',
    name: animation instanceof CSSAnimation ? animation.animationName : animation instanceof CSSTransition ? animation.transitionProperty : null,
    state: animation.playState,
    time: animation.currentTime,
  })
  document.head.append(style)
  document.body.append(original)
  try {
    await waitFor(() => original.getAnimations().some(animation => animation instanceof CSSAnimation), 2000, 'the original keyframe animation')
    await new Promise(requestAnimationFrame)
    original.style.opacity = '0.2'
    await waitFor(() => original.getAnimations().some(animation => animation instanceof CSSTransition), 2000, 'the original opacity transition')
    const effects = original.getAnimations()
    const keyframe = effects.find(animation => animation instanceof CSSAnimation)
    const transition = effects.find(animation => animation instanceof CSSTransition)
    if (!keyframe || !transition) throw new Error('The mixed-motion fixture requires both real CSS effects')
    held = holdMotion(original)
    await Promise.all(held.map(animation => animation.ready))
    keyframe.currentTime = 683
    transition.currentTime = 284
    const clone = original.cloneNode(true)
    if (!(clone instanceof HTMLElement)) throw new Error('Cloning the motion element must preserve its element type')
    copy = clone
    document.body.append(copy)
    const before = { original: original.getAnimations().map(describe), copy: copy.getAnimations().map(describe) }
    matchMotion(original, copy)
    const matched = copy.getAnimations().map(describe)
    releaseMotion(held)
    held = []
    await Promise.all([...original.getAnimations(), ...copy.getAnimations()].map(animation => animation.ready))
    return { before, matched, released: { original: original.getAnimations().map(describe), copy: copy.getAnimations().map(describe) } }
  } finally {
    releaseMotion(held)
    original.remove()
    copy?.remove()
    style.remove()
  }
}

/**
 * Capture the field fixture and hand back its pixels.
 *
 * The cross-engine comparison this feeds is the parity law itself: whatever
 * one engine draws for a subtree, the other has to draw too. HTML-in-canvas
 * was measured byte-identical to a browser screenshot of the same element
 * (2026-09-11, Flight card at dpr 2, MAE 0.000), so agreeing with it is
 * agreeing with the DOM.
 */
async function fieldPixels(): Promise<FieldPixels> {
  // Both before the source exists. A source that is not live captures on
  // input and structure, not on a face or an image arriving, so a first
  // capture taken before either landed would be the one that stands.
  //
  // The returned faces, never `fonts.check()`: check answers true for a
  // family the document has never heard of, because the fallback it would
  // use IS available. It said the guest face had resolved while both engines
  // were drawing a fallback, which is the vacuous pass this guards.
  const matched = await document.fonts.load(`900 34px '${GUEST_FAMILY}'`)
  const guestFace = matched.length > 0 && matched.every((face) => face.status === 'loaded')
  await document.fonts.ready
  const mark = new Image()
  mark.src = '/mark.png'
  await mark.decode().catch(() => undefined)

  const source = createDomTextureSource(fieldMarkup(), FIELD_BOX[0], FIELD_BOX[1], {
    label: 'engine-fields',
  })
  try {
    await waitFor(() => source.painted(), 15_000, 'first paint of the field fixture')
    await settle(source)
    const url = source.canvas.toDataURL('image/png')
    const size = [source.canvas.width, source.canvas.height]

    // The carried case, and it is the one that broke: unequal per-axis
    // density, then a resize the band absorbs, so the store is neither
    // square nor an exact multiple of the box. An engine that rasters at
    // its own size and lets the source stretch the answer is wrong here and
    // nowhere else.
    source.setRasterScale(2.4, 1.1)
    await settle(source)
    const carriedBox = [Math.round(FIELD_BOX[0] * 1.15), Math.round(FIELD_BOX[1] * 1.15)] as const
    const carried = await resizeInMotion(source, [FIELD_BOX[0] + 1, FIELD_BOX[1]], carriedBox, (receipt) => {
      const [densityX, densityY] = source.rasterScale()
      const [texelsX, texelsY] = receipt.boxStore
      return {
        url: source.canvas.toDataURL('image/png'),
        size: [source.canvas.width, source.canvas.height],
        bandHeld: texelsX !== Math.round(carriedBox[0] * densityX) || texelsY !== Math.round(carriedBox[1] * densityY),
      }
    })
    return {
      url,
      size,
      carried: carried.url,
      carriedSize: carried.size,
      carriedBandHeld: carried.bandHeld,
      // Both engines agreeing on a fallback face is a pass that proves
      // nothing, so the fixture says whether it was covering anything.
      guestFace,
      sheetOpaque: guestSheetOpaque(),
      markDrawn: mark.naturalWidth > 0,
    }
  } finally {
    source.dispose()
  }
}

interface FieldPixels {
  url: string
  size: number[]
  carried: string
  carriedSize: number[]
  /** The carried paint landed in a store the band kept, not an exact one. */
  carriedBandHeld: boolean
  /** The guest face resolved, so the fixture drew what it set out to. */
  guestFace: boolean
  /** Its stylesheet still refuses its rules to script. */
  sheetOpaque: boolean
  /** The image the clone has to inline actually decoded. */
  markDrawn: boolean
}

interface CaptureEngines {
  ready: boolean
  requested: string
  available: boolean
  run: () => Promise<EngineReport>
  fields: () => Promise<FieldPixels>
  nativeRaster: typeof nativeRaster
  mixedMotion: typeof mixedMotion
}

declare global {
  interface Window {
    __captureEngines: CaptureEngines
  }
}

const available = captureEngine().available()
window.__captureEngines = { ready: true, requested, available, run, fields: fieldPixels, nativeRaster, mixedMotion }

const hud = document.getElementById('hud')!
hud.innerHTML = available
  ? `capture-engines: <b>${captureEngine().name}</b> — drive with <code>__captureEngines.run()</code>`
  : `capture-engines: <span class="bad">${captureEngine().name} unavailable here</span>`
