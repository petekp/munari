export interface FaultCase {
  readonly label: string
  /** The case's failure, or null when it passed. */
  readonly failure: string | null
}

export interface FaultReport {
  readonly fault: string | null
  readonly cases: readonly FaultCase[]
}

export interface DeclaredFault {
  readonly about: string
  readonly env?: Readonly<Record<string, string>>
  /** The labels of the cases the fault must fail, each exactly as the gate reports it. */
  readonly cases: readonly string[]
  readonly fails: RegExp
  /** The labels of controls that must run once and pass under the fault. */
  readonly passes?: readonly string[]
}

export function faultRunProblems(run: {
  readonly faultName: string
  readonly fault: DeclaredFault
  readonly exit: { readonly status: number | null; readonly signal: string | null }
  readonly report: FaultReport | null
}): string[]
