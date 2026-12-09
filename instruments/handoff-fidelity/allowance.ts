// Row allowance — the residual difference a decision accepts on the
// handoffs of one case's step, narrowed by engine, device scale, direction
// and occurrence where the decision names them.
//
// The law: a handoff an allowance names passes when no recorded frame has
// more differing pixels than `pixels` (any number when it is unset) and no
// differing pixel moves a channel more than `levels`. Everything else the
// gate judges as before. A fault is not asked to fail a handoff whose
// allowance accepts its shade on every pixel: no pixel count, and `levels` at
// or above the fault's.
//
// Two cases carry them (2026-12-09). genie's second snapDOM landing at DPR 2,
// on the desk, differs at one pixel by 19 levels, which Chrome's raster of
// snapDOM's SVG image makes (decisions.md #106, platform.md #48). Its first
// landing, in the dock, draws no window, so the allowance names the second. gpu-studio's flight card,
// in its flight, note and card-selection steps, differs by exactly one level on 7,316 px at DPR 1 and 29,372 px at DPR 2,
// from the store's 8-bit premultiplied rounding (#107).
//
// cases.mjs declares each allowance; run.mjs attaches it to the handoffs it
// names; report.ts and faultVerdict.ts judge them.

export interface Allowance {
  readonly step: string
  readonly engine?: string
  readonly density?: number
  readonly direction?: string
  /** The handoff's place, from 1, among the row's handoffs with its label; any when unset. */
  readonly occurrence?: number
  /** The most differing pixels in any one frame; any number when unset. */
  readonly pixels?: number
  /** The most levels any differing pixel may move a channel. */
  readonly levels: number
  /** The decisions.md entry that accepts it. */
  readonly decision: number
}

interface AllowanceRow {
  readonly engine: string
  readonly density: number
  readonly handoffs: readonly { readonly label: string }[]
}

/** The allowance that names the row's handoff at `index`, by its label's step and direction, its occurrence, and the recording's engine and device scale. */
export function allowanceFor(allowed: readonly Allowance[], row: AllowanceRow, index: number): Allowance | undefined {
  const { label } = row.handoffs[index] ?? { label: '' }
  const [step, direction] = label.split(' ')
  const occurrence = row.handoffs.slice(0, index + 1).filter((handoff) => handoff.label === label).length
  return allowed.find((allowance) => allowance.step === step &&
    (allowance.engine === undefined || allowance.engine === row.engine) &&
    (allowance.density === undefined || allowance.density === row.density) &&
    (allowance.direction === undefined || allowance.direction === direction) &&
    (allowance.occurrence === undefined || allowance.occurrence === occurrence))
}

/** Whether the allowance accepts a fault that moves every covered pixel `levels`. */
export const acceptsShade = (allowance: Allowance | undefined, levels: number | undefined): boolean =>
  allowance !== undefined && levels !== undefined && allowance.pixels === undefined && allowance.levels >= levels
