// Gate report — the shape of the report.json gate:handoff-fidelity writes,
// which the fault verdict and the regression list read back.

export interface ReportHandoff {
  readonly label: string
  readonly worst: { readonly pixels: number; readonly maxDelta?: number }
}

export interface ReportRow {
  readonly name: string
  readonly entry: string
  readonly engine: string
  readonly error?: string
  readonly handoffs?: readonly ReportHandoff[]
}

export interface Report {
  readonly fault: string | null
  readonly window: number
  readonly rows: readonly ReportRow[]
}
