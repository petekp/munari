// Flight handoff scorer — pure verdicts on recorded Flight liftoff, landing and crumple frames.
//
// The law: a handoff neither blanks the card nor doubles or drops its translucent
// shadow for a frame (decisions.md #27). The landing verdict judges the swap by
// page-frame identity: the step from the last frame the canvas presented to the
// first frame the page presented, and every page frame after it against rest.
// Descent frames before the swap are not compared with rest, because a card
// still above the page casts a darker shadow by design.
//
// The fault, measured 2026-11-30: the landing window was chosen by screencast
// timestamp against a DOM mutation time. Timestamps lag page content, so 1-3
// descent frames fell in the window. On macOS Metal the real swap step was
// 2.6-3.1 luma in 20 runs while the window read 2.7-4.8; Linux SwiftShader CI
// failed 4 of 6 pushes at 6.9-10.8 with no evidence of a swap fault.
//
// Ownership: `run.mjs` records frames and which presenter painted each page
// frame; this module only judges them.

export interface FlightSampleFrame {
  readonly index: number
  readonly centerLuma: number
  readonly shadowStripLuma: number
}

export interface FlightHandoffSummary {
  readonly ok: boolean
  readonly maxBlankDrop: number
  readonly maxShadowDelta: number
  readonly reason: string | null
}

// Resting card paper is ~242 luma while bench paper is ~216 (~26 luma apart);
// a 1-frame blank drop falls >= 20 luma, while normal AA shifts < 3.
export const MAX_BLANK_LUMA_DROP = 8

// Matches decisions.md #27 (`TRANSFER_LUMA_TOLERANCE = 6` in gate:genie-shadow).
export const MAX_SHADOW_SWAP_DELTA = 6

export function verifyHandoffSequence(
  frames: readonly FlightSampleFrame[],
  baselineCardLuma: number,
  baselineShadowLuma: number,
  boundaryFrameCount = frames.length,
): FlightHandoffSummary {
  let maxBlankDrop = 0
  let maxShadowDelta = 0
  let reason: string | null = null

  for (let i = 0; i < frames.length; i++) {
    const f = frames[i]!
    const blankDrop = baselineCardLuma - f.centerLuma
    if (blankDrop > maxBlankDrop) maxBlankDrop = blankDrop
    if (blankDrop > MAX_BLANK_LUMA_DROP && !reason) {
      reason = `Blank card dropout at frame ${f.index}: card luma dropped ${blankDrop.toFixed(1)} (${f.centerLuma.toFixed(1)} vs ${baselineCardLuma.toFixed(1)})`
    }
    if (i < boundaryFrameCount) {
      const shadowDelta = Math.abs(f.shadowStripLuma - baselineShadowLuma)
      if (shadowDelta > maxShadowDelta) maxShadowDelta = shadowDelta
      if (shadowDelta > MAX_SHADOW_SWAP_DELTA && !reason) {
        reason = `Shadow continuity fault at frame ${f.index}: strip luma delta ${shadowDelta.toFixed(1)} (${f.shadowStripLuma.toFixed(1)} vs ${baselineShadowLuma.toFixed(1)})`
      }
    }
  }

  return {
    ok: reason === null,
    maxBlankDrop: Number(maxBlankDrop.toFixed(2)),
    maxShadowDelta: Number(maxShadowDelta.toFixed(2)),
    reason,
  }
}

// ── landing swap ─────────────────────────────────────────────────────────

export type Presenter = 'canvas' | 'page'

export interface LandingFrame extends FlightSampleFrame {
  /** The page frame this image shows, or null when its clock strip was unreadable. */
  readonly pageFrame: number | null
}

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

const round2 = (n: number) => Number(n.toFixed(2))

/**
 * Judges a landing recording whose frames run from the descent through the swap
 * to the resting page. `presenters` maps each page frame to who painted the card.
 * Images recorded before the presenter log's first page frame, or before the
 * clock's first frame, are skipped; any later unreadable or unmapped frame fails,
 * as does a recording without both sides.
 */
export function verifyLandingSwap(
  frames: readonly LandingFrame[],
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
  const firstLogged = Math.min(...presenters.keys())
  const firstReadable = frames.findIndex((f) => f.pageFrame !== null && f.pageFrame >= firstLogged)
  if (firstReadable < 0) return failed('No landing frame carries a readable page clock inside the presenter log')

  const classified: { frame: LandingFrame; presenter: Presenter }[] = []
  for (const frame of frames.slice(firstReadable)) {
    if (frame.pageFrame === null) return failed(`Unreadable page clock at frame ${frame.index}`)
    const presenter = presenters.get(frame.pageFrame)
    if (presenter === undefined) return failed(`No presenter recorded for page frame ${frame.pageFrame} (frame ${frame.index})`)
    const previous = classified[classified.length - 1]
    if (previous?.presenter === 'page' && presenter === 'canvas') {
      return failed(`The canvas presented again after the swap at frame ${frame.index}`)
    }
    classified.push({ frame, presenter })
  }

  const canvas = classified.filter((c) => c.presenter === 'canvas').map((c) => c.frame)
  const page = classified.filter((c) => c.presenter === 'page').map((c) => c.frame)
  const lastCanvas = canvas[canvas.length - 1]
  const firstPage = page[0]
  if (lastCanvas === undefined || firstPage === undefined) {
    return failed(`The recording lacks a ${lastCanvas === undefined ? 'canvas' : 'page'} frame around the swap`, {
      canvasFrames: canvas.length,
      pageFrames: page.length,
    })
  }

  let reason: string | null = null
  let maxBlankDrop = 0
  for (const f of [lastCanvas, ...page]) {
    const blankDrop = baselineCardLuma - f.centerLuma
    maxBlankDrop = Math.max(maxBlankDrop, blankDrop)
    if (blankDrop > MAX_BLANK_LUMA_DROP && !reason) {
      reason = `Blank card dropout at frame ${f.index}: card luma dropped ${blankDrop.toFixed(1)} (${f.centerLuma.toFixed(1)} vs ${baselineCardLuma.toFixed(1)})`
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
    canvasFrames: canvas.length,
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
