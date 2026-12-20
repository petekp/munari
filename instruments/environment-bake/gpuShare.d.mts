export const SHARE: number
export const SHARE_WINDOW_MS: number

export interface ShareOverrun {
  readonly first: number
  readonly last: number
  readonly spentMs: number
  readonly allowedMs: number
}

export function shareOverruns(starts: readonly number[], costMs: number): ShareOverrun[]
export function shareSpentFraction(starts: readonly number[], costMs: number): number
