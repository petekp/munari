// Row allowance — the residual difference a decision accepts on the
// handoffs of one case's step, narrowed by engine, device scale and
// direction where the decision names them.
//
// The law: a handoff an allowance names passes when no recorded frame has
// more differing pixels than `pixels` (any number when it is unset) and no
// differing pixel moves a channel more than `levels`. Everything else the
// gate judges as before. A fault is not asked to fail a handoff whose
// allowance accepts its shade on every pixel: no pixel count, and `levels` at
// or above the fault's.
//
// Two rows carry one (2026-12-09). genie's second snapDOM landing at DPR 2
// differs at one pixel by 19 levels, which Chrome's raster of snapDOM's SVG
// image makes (decisions.md #106, platform.md #48). gpu-studio's flight
// differs by exactly one level on 7,316 px at DPR 1 and 29,372 px at DPR 2,
// from the store's 8-bit premultiplied rounding (#107).
//
// cases.mjs declares each allowance; run.mjs attaches it to the handoffs it
// names; report.ts and faultVerdict.ts judge them.

export interface Allowance {
  readonly step: string
  readonly engine?: string
  readonly density?: number
  readonly direction?: string
  /** The most differing pixels in any one frame; any number when unset. */
  readonly pixels?: number
  /** The most levels any differing pixel may move a channel. */
  readonly levels: number
  /** The decisions.md entry that accepts it. */
  readonly decision: number
}

/** The allowance that names a handoff, by its label's step and direction and the recording's engine and device scale. */
export function allowanceFor(allowed: readonly Allowance[], engine: string, density: number, label: string): Allowance | undefined {
  const [step, direction] = label.split(' ')
  return allowed.find((allowance) => allowance.step === step &&
    (allowance.engine === undefined || allowance.engine === engine) &&
    (allowance.density === undefined || allowance.density === density) &&
    (allowance.direction === undefined || allowance.direction === direction))
}

/** Whether the allowance accepts a fault that moves every covered pixel `levels`. */
export const acceptsShade = (allowance: Allowance | undefined, levels: number | undefined): boolean =>
  allowance !== undefined && levels !== undefined && allowance.pixels === undefined && allowance.levels >= levels
