import type { StepRecord } from './requiredJobs.mjs'

export interface RepeatRun {
  readonly run: number
  readonly result: 'passed' | 'failed' | 'missing'
  readonly processor: string | null
  readonly startedAt: string | null
  readonly seconds: number | null
  readonly exit: number | null
  readonly signal: string | null
  readonly timedOut: boolean
  readonly files: string | null
}

export interface RepeatCount {
  readonly passed: number
  readonly failed: number
  readonly missing: number
  readonly runs: readonly RepeatRun[]
}

export const MAX_JOBS: 15
export const MAX_COUNT: 150
export const RUN_LIMIT_MINUTES: 20

export function parseCount(text: string): number
export function parseGate(gate: string): { args: string[]; env: Record<string, string> }
export function jobsFor(count: number): number[]
export function runsOfJob(job: number, count: number): number[]
export function runLabel(run: number, gate: string): string
export function countRuns(input: {
  readonly gate: string
  readonly count: number
  readonly records: readonly StepRecord[]
  readonly runners: Readonly<Record<string, { readonly processor: string }>>
}): RepeatCount
export function countMarkdown(results: RepeatCount & { readonly gate: string; readonly branch: string; readonly commit: string; readonly count: number }): string
