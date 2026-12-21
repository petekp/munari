export const DEADLINE_FACTOR: 1.5
export const MIN_DEADLINE_S: 60
export const SLOWEST_CI_PASS_S: Readonly<Record<string, number>>

export function hardDeadlineSeconds(script: string, env?: Readonly<Record<string, string | undefined>>): number
export function armHardDeadline(scriptUrl: string, onHit?: (seconds: number) => void): ReturnType<typeof setTimeout>
