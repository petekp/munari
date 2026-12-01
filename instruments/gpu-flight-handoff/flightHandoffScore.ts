// Flight handoff scorer — pure verdicts on recorded Flight liftoff, landing and crumple frames.
//
// The law: a handoff neither blanks the card nor doubles or drops its translucent
// shadow for a frame (decisions.md #27). Both verdicts judge their swap by
// page-frame identity. Landing judges the step from the last frame the canvas
// presented to the first frame the page presented, and every page frame after it
// against rest. Liftoff judges every page frame from the press to the first canvas
// frame against rest, and the step into it. Canvas frames of a card above the page
// (the descent, and the climb after that first image) are not compared with rest,
// because such a card casts a darker shadow by design.
//
// The fault, measured 2026-11-30: the landing window was chosen by screencast
// timestamp against a DOM mutation time. Timestamps lag page content, so 1-3
// descent frames fell in the window. On macOS Metal the real swap step was
// 2.6-3.1 luma in 20 runs while the window read 2.7-4.8; Linux SwiftShader CI
// failed 4 of 6 pushes at 6.9-10.8 with no evidence of a swap fault.
//
// Both verdicts also fail when the recorded images skip a page frame inside the
// judged span, because a swap step between non-adjacent frames is not the swap
// (screencastCoverage.ts law). Without this, the nearest recorded images were
// compared even when the frame between them was never recorded.
//
// Liftoff names its span by page frames, never by image order. Measured
// 2026-12-01: hosted CI run 46612398601 failed snapDOM liftoff on image 0, which
// had no readable clock and read bench paper (216.2) at the card. In 16 hosted
// liftoff recordings with a phase strip painted from page load, 12 began with
// such an image, and 10 of those showed the page before the gate's hover had
// finished. m2 recorded none in 20. An image without this recording's clock shows
// some moment before the recording, so it is not evidence of the liftoff.
//
// Ownership: `run.mjs` records frames and which presenter painted each page
// frame; this module only judges them.

export interface FlightSampleFrame {
  readonly index: number
  readonly centerLuma: number
  readonly shadowStripLuma: number
}

// Resting card paper is ~242 luma while bench paper is ~216 (~26 luma apart);
// a 1-frame blank drop falls >= 20 luma, while normal AA shifts < 3.
export const MAX_BLANK_LUMA_DROP = 8

// Matches decisions.md #27 (`TRANSFER_LUMA_TOLERANCE = 6` in gate:genie-shadow).
export const MAX_SHADOW_SWAP_DELTA = 6

// ── swaps ────────────────────────────────────────────────────────────────

import { requireConsecutivePageFrames, requirePageFrameSpan } from '../screencastCoverage.ts'

export type Presenter = 'canvas' | 'page'

export interface HandoffFrame extends FlightSampleFrame {
  /** The page frame this image shows, or null when its clock strip was unreadable. */
  readonly pageFrame: number | null
}

const round2 = (n: number) => Number(n.toFixed(2))

const blankReason = (f: FlightSampleFrame, drop: number, baselineCardLuma: number) =>
  `Blank card dropout at frame ${f.index}: card luma dropped ${drop.toFixed(1)} (${f.centerLuma.toFixed(1)} vs ${baselineCardLuma.toFixed(1)})`

/** Why the judged images skip a page frame, or null when they show every one. */
const coverageFault = (span: readonly HandoffFrame[]) => {
  try {
    requireConsecutivePageFrames(span.map((f) => f.pageFrame))
    return null
  } catch (error) {
    return `${error instanceof Error ? error.message : String(error)} (frames ${span[0]?.index} to ${span[span.length - 1]?.index}, inside the judged span)`
  }
}

/** Why a judged image lacks page-frame identity, or null when it has it. */
const identityFault = (f: HandoffFrame, presenters: ReadonlyMap<number, Presenter>) => {
  if (f.pageFrame === null) return `Unreadable page clock at frame ${f.index}, inside the judged span`
  if (presenters.has(f.pageFrame)) return null
  return `No presenter recorded for page frame ${f.pageFrame} (frame ${f.index}), inside the judged span`
}

// ── liftoff swap ─────────────────────────────────────────────────────────

export interface LiftoffSwapVerdict {
  readonly ok: boolean
  readonly reason: string | null
  readonly pageFrames: number
  readonly lastPageShadowLuma: number | null
  readonly firstCanvasShadowLuma: number | null
  readonly swapStep: number | null
  readonly maxShadowDelta: number | null
  readonly maxBlankDrop: number
}

/**
 * Judges a liftoff recording whose frames run from the resting page into the
 * canvas. `pressFrame` is a page frame the clock showed before the press was
 * sent. The judged span runs from the last image showing `pressFrame` or earlier
 * to the first canvas image, and every image in it must carry a readable, mapped
 * page frame with none skipped. Images before the span are not judged.
 */
export function verifyLiftoffSwap(
  frames: readonly HandoffFrame[],
  presenters: ReadonlyMap<number, Presenter>,
  pressFrame: number,
  baselineCardLuma: number,
  baselineShadowLuma: number,
): LiftoffSwapVerdict {
  const failed = (reason: string): LiftoffSwapVerdict => ({
    ok: false,
    reason,
    pageFrames: 0,
    lastPageShadowLuma: null,
    firstCanvasShadowLuma: null,
    swapStep: null,
    maxShadowDelta: null,
    maxBlankDrop: 0,
  })

  if (presenters.size === 0) return failed('No presenter was recorded for any page frame')
  const presenterOf = (f: HandoffFrame) => (f.pageFrame === null ? undefined : presenters.get(f.pageFrame))
  const firstCanvasIndex = frames.findIndex((f) => presenterOf(f) === 'canvas')
  const firstCanvasFrame = frames[firstCanvasIndex]?.pageFrame
  if (firstCanvasFrame === undefined || firstCanvasFrame === null) return failed('The recording lacks a canvas frame around the swap')
  const returned = frames.slice(firstCanvasIndex).find((f) => presenterOf(f) === 'page')
  if (returned) return failed(`The page presented again after the swap at frame ${returned.index}`)

  const shown = frames.map((f) => f.pageFrame)
  try {
    requirePageFrameSpan(shown, pressFrame, firstCanvasFrame)
  } catch (error) {
    return failed(`${error instanceof Error ? error.message : String(error)} (press at page frame ${pressFrame})`)
  }
  const spanStart = shown.map((f) => f !== null && f <= pressFrame).lastIndexOf(true)
  const judged = frames.slice(spanStart, firstCanvasIndex + 1)
  for (const f of judged) {
    const fault = identityFault(f, presenters)
    if (fault !== null) return failed(fault)
  }
  const firstCanvas = judged[judged.length - 1]
  const lastPage = judged[judged.length - 2]
  if (!firstCanvas || !lastPage) return failed('The recording lacks a page frame around the swap')

  let reason: string | null = null
  let maxBlankDrop = 0
  for (const f of judged) {
    const blankDrop = baselineCardLuma - f.centerLuma
    maxBlankDrop = Math.max(maxBlankDrop, blankDrop)
    if (blankDrop > MAX_BLANK_LUMA_DROP && !reason) reason = blankReason(f, blankDrop, baselineCardLuma)
  }

  const swapStep = Math.abs(firstCanvas.shadowStripLuma - lastPage.shadowStripLuma)
  if (swapStep > MAX_SHADOW_SWAP_DELTA && !reason) {
    reason = `Shadow step at the swap: frame ${lastPage.index} (page) ${lastPage.shadowStripLuma.toFixed(1)} to frame ${firstCanvas.index} (canvas) ${firstCanvas.shadowStripLuma.toFixed(1)}`
  }

  let maxShadowDelta = 0
  for (const f of judged) {
    const delta = Math.abs(f.shadowStripLuma - baselineShadowLuma)
    maxShadowDelta = Math.max(maxShadowDelta, delta)
    if (delta > MAX_SHADOW_SWAP_DELTA && !reason) {
      reason = `Liftoff shadow fault at frame ${f.index}: strip luma delta ${delta.toFixed(1)} (${f.shadowStripLuma.toFixed(1)} vs ${baselineShadowLuma.toFixed(1)})`
    }
  }

  return {
    ok: reason === null,
    reason,
    pageFrames: judged.length - 1,
    lastPageShadowLuma: round2(lastPage.shadowStripLuma),
    firstCanvasShadowLuma: round2(firstCanvas.shadowStripLuma),
    swapStep: round2(swapStep),
    maxShadowDelta: round2(maxShadowDelta),
    maxBlankDrop: round2(maxBlankDrop),
  }
}

// ── landing swap ─────────────────────────────────────────────────────────

export interface LandingSwapVerdict {
  readonly ok: boolean
  readonly reason: string | null
  readonly canvasFrames: number
  readonly pageFrames: number
  readonly lastCanvasShadowLuma: number | null
  readonly firstPageShadowLuma: number | null
  readonly swapStep: number | null
  readonly maxPostSwapShadowDelta: number | null
  readonly maxBlankDrop: number
}

/**
 * Judges a landing recording whose frames run from the descent through the swap
 * to the resting page. `presenters` maps each page frame to who painted the card.
 * The judged span runs from the last readable canvas image to the end: every
 * image in it must carry a readable, mapped page frame. Unreadable or unmapped
 * images before it are descent frames and are skipped, because a page frame can
 * never precede a canvas frame without failing.
 */
export function verifyLandingSwap(
  frames: readonly HandoffFrame[],
  presenters: ReadonlyMap<number, Presenter>,
  baselineCardLuma: number,
  baselineShadowLuma: number,
): LandingSwapVerdict {
  const failed = (reason: string, partial: Partial<LandingSwapVerdict> = {}): LandingSwapVerdict => ({
    ok: false,
    reason,
    canvasFrames: 0,
    pageFrames: 0,
    lastCanvasShadowLuma: null,
    firstPageShadowLuma: null,
    swapStep: null,
    maxPostSwapShadowDelta: null,
    maxBlankDrop: 0,
    ...partial,
  })

  if (presenters.size === 0) return failed('No presenter was recorded for any page frame')
  const presenterOf = (f: HandoffFrame) => (f.pageFrame === null ? undefined : presenters.get(f.pageFrame))

  let canvasFrames = 0
  let lastCanvasIndex = -1
  let sawPage = false
  for (let i = 0; i < frames.length; i++) {
    const presenter = presenterOf(frames[i]!)
    if (presenter === 'canvas') {
      if (sawPage) return failed(`The canvas presented again after the swap at frame ${frames[i]!.index}`)
      canvasFrames++
      lastCanvasIndex = i
    } else if (presenter === 'page') {
      sawPage = true
    }
  }
  if (lastCanvasIndex < 0) return failed('The recording lacks a canvas frame around the swap')

  const judged = frames.slice(lastCanvasIndex)
  for (const f of judged) {
    const fault = identityFault(f, presenters)
    if (fault !== null) return failed(fault, { canvasFrames })
  }

  const coverage = coverageFault(judged)
  if (coverage !== null) return failed(coverage, { canvasFrames })

  const lastCanvas = judged[0]!
  const page = judged.slice(1)
  const firstPage = page[0]
  if (firstPage === undefined) return failed('The recording lacks a page frame around the swap', { canvasFrames })

  let reason: string | null = null
  let maxBlankDrop = 0
  for (const f of [lastCanvas, ...page]) {
    const blankDrop = baselineCardLuma - f.centerLuma
    maxBlankDrop = Math.max(maxBlankDrop, blankDrop)
    if (blankDrop > MAX_BLANK_LUMA_DROP && !reason) {
      reason = blankReason(f, blankDrop, baselineCardLuma)
    }
  }

  const swapStep = Math.abs(firstPage.shadowStripLuma - lastCanvas.shadowStripLuma)
  if (swapStep > MAX_SHADOW_SWAP_DELTA && !reason) {
    reason = `Shadow step at the swap: frame ${lastCanvas.index} (canvas) ${lastCanvas.shadowStripLuma.toFixed(1)} to frame ${firstPage.index} (page) ${firstPage.shadowStripLuma.toFixed(1)}`
  }

  let maxPostSwapShadowDelta = 0
  for (const f of page) {
    const delta = Math.abs(f.shadowStripLuma - baselineShadowLuma)
    maxPostSwapShadowDelta = Math.max(maxPostSwapShadowDelta, delta)
    if (delta > MAX_SHADOW_SWAP_DELTA && !reason) {
      reason = `Post-swap shadow fault at frame ${f.index}: strip luma delta ${delta.toFixed(1)} (${f.shadowStripLuma.toFixed(1)} vs ${baselineShadowLuma.toFixed(1)})`
    }
  }

  return {
    ok: reason === null,
    reason,
    canvasFrames,
    pageFrames: page.length,
    lastCanvasShadowLuma: round2(lastCanvas.shadowStripLuma),
    firstPageShadowLuma: round2(firstPage.shadowStripLuma),
    swapStep: round2(swapStep),
    maxPostSwapShadowDelta: round2(maxPostSwapShadowDelta),
    maxBlankDrop: round2(maxBlankDrop),
  }
}

// ── crumple ──────────────────────────────────────────────────────────────

export interface CrumpleShadowCheck {
  readonly ok: boolean
  readonly vacatedError: number
  readonly wadDrop: number
  readonly reason: string | null
}

export function verifyCrumpleShadow(
  vacatedLeftLuma: number,
  wadUnderLuma: number,
  benchLuma: number,
): CrumpleShadowCheck {
  const vacatedError = Math.abs(vacatedLeftLuma - benchLuma)
  const wadDrop = benchLuma - wadUnderLuma
  let reason: string | null = null
  if (vacatedError > 4) {
    reason = `Crumple left stale shadow in vacated rect (vacated=${vacatedLeftLuma.toFixed(1)}, bench=${benchLuma.toFixed(1)})`
  } else if (wadDrop < 6) {
    reason = `Crumple dropped wad shadow (wadUnder=${wadUnderLuma.toFixed(1)}, bench=${benchLuma.toFixed(1)}, drop=${wadDrop.toFixed(1)})`
  }
  return {
    ok: reason === null,
    vacatedError: Number(vacatedError.toFixed(2)),
    wadDrop: Number(wadDrop.toFixed(2)),
    reason,
  }
}
