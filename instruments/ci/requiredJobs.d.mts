export interface AttemptRecord {
  readonly attempt: number
  readonly passed: boolean
  readonly exit: number | null
  readonly signal: string | null
  readonly timedOut: boolean
  readonly seconds: number
}

export interface StepRecord {
  readonly artifact: string
  readonly step: string
  readonly outcome: 'passed' | 'passed on retry' | 'failed' | 'cancelled'
  readonly attempts: readonly AttemptRecord[]
}

export function jobsNotPassed(needs: Readonly<Record<string, { readonly result: string }>>): { job: string; result: string }[]
export function readRecords(dir: string): StepRecord[]
export function summaryMarkdown(failedJobs: readonly { readonly job: string; readonly result: string }[], records: readonly StepRecord[]): string
