export type StepOutcome = 'passed' | 'passed on retry' | 'failed'

export function slug(label: string): string
export function outcomeOf(passes: readonly boolean[]): StepOutcome
export function resultsRoot(env?: Readonly<Record<string, string | undefined>>): string
export function runAttempts(options: {
  readonly label: string
  readonly command: string
  readonly args: readonly string[]
  readonly env?: Readonly<Record<string, string>>
  readonly limitMs?: number
  readonly root?: string
}): Promise<StepOutcome>
