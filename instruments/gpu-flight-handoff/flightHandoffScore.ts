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
// Both verdicts refuse a recording whose images skip a page frame, or show an
// unreadable clock, inside the judged span, because a swap step between
// non-adjacent frames is not the swap (screencastCoverage.ts law). A refusal is
// missing evidence, never a handoff verdict: the verdict says `refused`, and
// run.mjs records the cycle again (handoff-fidelity/recordAttempts.ts). A
// recorded image that shows a fault still fails a refused recording, and so does
// a swap step whose two frames were both recorded, so a retry cannot hide them.
//
// Both spans are named by the presenter log's page frames, never by image order:
// a skipped swap image would otherwise move the span onto a climbing or
// descending card. Landing's ends at the page frame its recording was stopped
// through. Measured 2026-12-14: main run 49297894485 refused a snapDOM landing
// that showed every frame from the last canvas frame (27) through its end (31),
// because the recorder delivered one more image after the stop point, of frame
// 33, and frame 32 was never recorded.
//
// Liftoff's span runs from the press. Measured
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

import { IncompleteScreencastError, requirePageFrameSpan } from '../screencastCoverage.ts'

export type Presenter = 'canvas' | 'page'

export interface HandoffFrame extends FlightSampleFrame {
  /** The page frame this image shows, or null when its clock strip was unreadable. */
  readonly pageFrame: number | null
}

const round2 = (n: number) => Number(n.toFixed(2))

const blankReason = (f: FlightSampleFrame, drop: number, baselineCardLuma: number) =>
  `Blank card dropout at frame ${f.index}: card luma dropped ${drop.toFixed(1)} (${f.centerLuma.toFixed(1)} vs ${baselineCardLuma.toFixed(1)})`

/**
 * The images from the last one showing `startFrame` or earlier to the first one
 * showing `endFrame` or later. `refusal` names missing evidence: a page frame no
 * image shows, or an unreadable clock, inside that span; `span` then holds the
 * readable images of frames `startFrame` to `endFrame`, which still show any
 * fault they recorded. `fault` names images that go backward, which a working
 * recorder never sends.
 */
const judgedSpan = (
  frames: readonly HandoffFrame[],
  startFrame: number,
  endFrame: number,
): { readonly span: readonly HandoffFrame[]; readonly refusal: string | null } | { readonly fault: string } => {
  const shown = frames.map((f) => f.pageFrame)
  const first = shown.map((f) => f !== null && f <= startFrame).lastIndexOf(true)
  const last = shown.findIndex((f) => f !== null && f >= endFrame)
  const refused = (refusal: string) => ({
    span: frames.filter((f) => f.pageFrame !== null && f.pageFrame >= startFrame && f.pageFrame <= endFrame),
    refusal,
  })
  const unreadable = first >= 0 && last > first ? frames.slice(first, last + 1).find((f) => f.pageFrame === null) : undefined
  if (unreadable) return refused(`Unreadable page clock at frame ${unreadable.index}, inside the judged span`)
  try {
    requirePageFrameSpan(shown, startFrame, endFrame)
  } catch (error) {
    if (!(error instanceof IncompleteScreencastError)) return { fault: error instanceof Error ? error.message : String(error) }
    return refused(`${error.message} (page frames ${startFrame} to ${endFrame}, the judged span)`)
  }
  return { span: frames.slice(first, last + 1), refusal: null }
}

/**
 * The first blank card among `cards` or wrong shadow among `shadows`, against
 * rest, with the largest readings. Each holds image by image, so it judges a
 * recording that skipped a frame too.
 */
function restFaults(
  cards: readonly HandoffFrame[],
  shadows: readonly HandoffFrame[],
  baselineCardLuma: number,
  baselineShadowLuma: number,
  shadowFault: string,
) {
  let reason: string | null = null
  let maxBlankDrop = 0
  for (const f of cards) {
    const blankDrop = baselineCardLuma - f.centerLuma
    maxBlankDrop = Math.max(maxBlankDrop, blankDrop)
    if (blankDrop > MAX_BLANK_LUMA_DROP && !reason) reason = blankReason(f, blankDrop, baselineCardLuma)
  }
  let maxShadowDelta = 0
  for (const f of shadows) {
    const delta = Math.abs(f.shadowStripLuma - baselineShadowLuma)
    maxShadowDelta = Math.max(maxShadowDelta, delta)
    if (delta > MAX_SHADOW_SWAP_DELTA && !reason) {
      reason = `${shadowFault} at frame ${f.index}: strip luma delta ${delta.toFixed(1)} (${f.shadowStripLuma.toFixed(1)} vs ${baselineShadowLuma.toFixed(1)})`
    }
  }
  return { reason, maxBlankDrop, maxShadowDelta }
}

/** Why a judged image has no presenter, or null when the log names one. */
const presenterFault = (f: HandoffFrame, presenters: ReadonlyMap<number, Presenter>) =>
  f.pageFrame !== null && presenters.has(f.pageFrame) ? null : `No presenter recorded for page frame ${f.pageFrame} (frame ${f.index}), inside the judged span`

/**
 * The shadow step from the last image of page frame `before` to the first image
 * of the frame after it, or null when either went unrecorded. Both frames are
 * adjacent, so the step is the swap even in a recording that skipped another frame.
 */
function swapPair(frames: readonly HandoffFrame[], before: number) {
  const from = frames.filter((f) => f.pageFrame === before).at(-1)
  const to = frames.find((f) => f.pageFrame === before + 1)
  return from && to ? { from, to, step: Math.abs(to.shadowStripLuma - from.shadowStripLuma) } : null
}

/** The presenter log in page-frame order. */
const presenterLog = (presenters: ReadonlyMap<number, Presenter>) => [...presenters].sort(([a], [b]) => a - b)

// ── liftoff swap ─────────────────────────────────────────────────────────

export interface LiftoffSwapVerdict {
  readonly ok: boolean
  /** True when the recording lacks evidence for the span, so it says nothing about the handoff. */
  readonly refused: boolean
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
 * sent, and the presenter log names the first canvas frame. The judged span runs
 * from the last image showing `pressFrame` or earlier to the first image of that
 * canvas frame, and every image in it must carry a readable, mapped page frame
 * with none skipped. Images before the span are not judged.
 */
export function verifyLiftoffSwap(
  frames: readonly HandoffFrame[],
  presenters: ReadonlyMap<number, Presenter>,
  pressFrame: number,
  baselineCardLuma: number,
  baselineShadowLuma: number,
): LiftoffSwapVerdict {
  const failed = (reason: string, refused = false): LiftoffSwapVerdict => ({
    ok: false,
    refused,
    reason,
    pageFrames: 0,
    lastPageShadowLuma: null,
    firstCanvasShadowLuma: null,
    swapStep: null,
    maxShadowDelta: null,
    maxBlankDrop: 0,
  })

  const log = presenterLog(presenters)
  const firstCanvasFrame = log.find(([, presenter]) => presenter === 'canvas')?.[0]
  if (firstCanvasFrame === undefined) return failed('The presenter log has no canvas frame')
  const returned = log.find(([frame, presenter]) => frame > firstCanvasFrame && presenter === 'page')
  if (returned) return failed(`The page presented again after the swap, at page frame ${returned[0]}`)
  if (firstCanvasFrame <= pressFrame) return failed(`The canvas presented at page frame ${firstCanvasFrame}, not after the press at page frame ${pressFrame}`)

  const covered = judgedSpan(frames, pressFrame, firstCanvasFrame)
  if ('fault' in covered) return failed(`${covered.fault} (press at page frame ${pressFrame})`)
  const judged = covered.span
  for (const f of judged) {
    const fault = presenterFault(f, presenters)
    if (fault !== null) return failed(fault)
  }

  const faults = restFaults(judged, judged, baselineCardLuma, baselineShadowLuma, 'Liftoff shadow fault')
  let reason = faults.reason
  const pair = swapPair(frames, firstCanvasFrame - 1)
  if (pair && pair.step > MAX_SHADOW_SWAP_DELTA && !reason) {
    reason = `Shadow step at the swap: frame ${pair.from.index} (page) ${pair.from.shadowStripLuma.toFixed(1)} to frame ${pair.to.index} (canvas) ${pair.to.shadowStripLuma.toFixed(1)}`
  }
  // A fault a recorded image shows fails the handoff even when another frame
  // went unrecorded; only a recording with no such image is refused.
  if (covered.refusal !== null) return failed(reason ?? `${covered.refusal}, press at page frame ${pressFrame}`, reason === null)
  if (!pair) return failed('The recording lacks a page frame around the swap')

  return {
    ok: reason === null,
    refused: false,
    reason,
    pageFrames: judged.length - 1,
    lastPageShadowLuma: round2(pair.from.shadowStripLuma),
    firstCanvasShadowLuma: round2(pair.to.shadowStripLuma),
    swapStep: round2(pair.step),
    maxShadowDelta: round2(faults.maxShadowDelta),
    maxBlankDrop: round2(faults.maxBlankDrop),
  }
}

// ── landing swap ─────────────────────────────────────────────────────────

export interface LandingSwapVerdict {
  readonly ok: boolean
  /** True when the recording lacks evidence for the span, so it says nothing about the handoff. */
  readonly refused: boolean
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
 * to the resting page. `presenters` maps each page frame to who painted the card,
 * and names the last canvas frame. The judged span runs from the first image of
 * that frame to the first image showing `endFrame` or later, the page frame the
 * recording was stopped through. Every image in it must carry a readable, mapped
 * page frame with none skipped. Descent images before it are not judged. Page
 * images after it, which arrived past the stop point, are held to rest image by
 * image, and no canvas frame may follow a page frame anywhere in the log.
 */
export function verifyLandingSwap(
  frames: readonly HandoffFrame[],
  presenters: ReadonlyMap<number, Presenter>,
  endFrame: number,
  baselineCardLuma: number,
  baselineShadowLuma: number,
): LandingSwapVerdict {
  const presenterOf = (f: HandoffFrame) => (f.pageFrame === null ? undefined : presenters.get(f.pageFrame))
  const canvasFrames = frames.filter((f) => presenterOf(f) === 'canvas').length
  const failed = (reason: string, partial: Partial<LandingSwapVerdict> = {}): LandingSwapVerdict => ({
    ok: false,
    refused: false,
    reason,
    canvasFrames,
    pageFrames: 0,
    lastCanvasShadowLuma: null,
    firstPageShadowLuma: null,
    swapStep: null,
    maxPostSwapShadowDelta: null,
    maxBlankDrop: 0,
    ...partial,
  })

  const log = presenterLog(presenters)
  const firstPageAt = log.findIndex(([, presenter]) => presenter === 'page')
  const lastCanvasFrame = log.slice(0, firstPageAt < 0 ? log.length : firstPageAt).filter(([, presenter]) => presenter === 'canvas').at(-1)?.[0]
  if (lastCanvasFrame === undefined) return failed('The presenter log has no canvas frame before the swap')
  if (firstPageAt < 0) return failed('The presenter log has no page frame after the swap')
  const returned = log.slice(firstPageAt).find(([, presenter]) => presenter === 'canvas')
  if (returned) return failed(`The canvas presented again after the swap, at page frame ${returned[0]}`)
  if (endFrame <= lastCanvasFrame) return failed(`The recording was stopped through page frame ${endFrame}, not after the last canvas frame ${lastCanvasFrame}`)

  const covered = judgedSpan(frames, lastCanvasFrame, endFrame)
  if ('fault' in covered) return failed(covered.fault)
  const judged = covered.span
  for (const f of judged) {
    const fault = presenterFault(f, presenters)
    if (fault !== null) return failed(fault)
  }
  const page = judged.filter((f) => presenterOf(f) === 'page')
  const afterEnd = frames.filter((f) => f.pageFrame !== null && f.pageFrame > endFrame && presenterOf(f) === 'page')

  const faults = restFaults([...judged, ...afterEnd], [...page, ...afterEnd], baselineCardLuma, baselineShadowLuma, 'Post-swap shadow fault')
  let reason = faults.reason
  const pair = swapPair(frames, lastCanvasFrame)
  if (pair && pair.step > MAX_SHADOW_SWAP_DELTA && !reason) {
    reason = `Shadow step at the swap: frame ${pair.from.index} (canvas) ${pair.from.shadowStripLuma.toFixed(1)} to frame ${pair.to.index} (page) ${pair.to.shadowStripLuma.toFixed(1)}`
  }
  // A fault a recorded image shows fails the handoff even when another frame
  // went unrecorded; only a recording with no such image is refused.
  if (covered.refusal !== null) return failed(reason ?? covered.refusal, { refused: reason === null, maxBlankDrop: round2(faults.maxBlankDrop) })
  if (!pair) return failed('The recording lacks a page frame around the swap')

  return {
    ok: reason === null,
    refused: false,
    reason,
    canvasFrames,
    pageFrames: page.length,
    lastCanvasShadowLuma: round2(pair.from.shadowStripLuma),
    firstPageShadowLuma: round2(pair.to.shadowStripLuma),
    swapStep: round2(pair.step),
    maxPostSwapShadowDelta: round2(faults.maxShadowDelta),
    maxBlankDrop: round2(faults.maxBlankDrop),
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
