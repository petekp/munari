export interface CanvasStats {
  readonly renderCount: number
  readonly workClaims: number
  readonly elapsedMs: number
  readonly framePending?: boolean
}

export interface SettleEvidence {
  readonly renders: number
  readonly canvasMs: number
  readonly wallMs: number
  readonly longestGapMs: number
}

export function settleCanvas(options: {
  readonly read: () => Promise<CanvasStats | undefined>
  /** Run after the first read; the settle then needs a frame drawn after it. */
  readonly request?: () => Promise<void>
  readonly pause: () => Promise<void>
  readonly now?: () => number
  /** Resolves after `ms` of wall time; a read or pause still running then fails the settle. */
  readonly deadline?: (ms: number) => { readonly promise: Promise<unknown>; readonly cancel: () => void }
  readonly label: string
  readonly budgetMs: number
}): Promise<SettleEvidence>

export function untilFrameAfter<T>(options: {
  readonly read: () => Promise<CanvasStats | undefined>
  readonly request: () => Promise<void>
  readonly check: () => Promise<T>
  readonly pause: () => Promise<void>
  readonly now?: () => number
  readonly deadline?: (ms: number) => { readonly promise: Promise<unknown>; readonly cancel: () => void }
  readonly label: string
  readonly budgetMs: number
}): Promise<SettleEvidence & { readonly value: T }>

export function untilCanvas<T>(options: {
  readonly read: () => Promise<CanvasStats | undefined>
  readonly check: () => Promise<T>
  readonly pause: () => Promise<void>
  readonly now?: () => number
  /** Resolves after `ms` of wall time; a read, check or pause still running then fails the wait. */
  readonly deadline?: (ms: number) => { readonly promise: Promise<unknown>; readonly cancel: () => void }
  readonly label: string
  readonly budgetMs: number
}): Promise<SettleEvidence & { readonly value: T }>
