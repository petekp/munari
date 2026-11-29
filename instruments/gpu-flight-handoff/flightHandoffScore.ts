// Pure frame scorer for Flight liftoff, landing, and crumple shadow continuity.
//
// Rejects 1-frame card blanking, 1-frame shadow dropout or double-shadow spikes
// across swaps (decisions.md #27), and stale rectangular shadows during crumple.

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
