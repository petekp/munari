export type StepOutcome = 'passed' | 'passed on retry' | 'failed'

export const GATE_ATTEMPTS: 2
export const FAULT_ATTEMPTS: 1

export function slug(label: string): string
export function outcomeOf(passes: readonly boolean[]): StepOutcome
export function resultsRoot(env?: Readonly<Record<string, string | undefined>>): string
export function runAttempts(options: {
  readonly label: string
  readonly command: string
  readonly args: readonly string[]
  readonly attempts: typeof GATE_ATTEMPTS | typeof FAULT_ATTEMPTS
  readonly env?: Readonly<Record<string, string>>
  readonly limitMs?: number
  readonly root?: string
}): Promise<StepOutcome>
