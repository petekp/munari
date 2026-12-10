export interface CanvasStats {
  readonly renderCount: number
  readonly workClaims: number
  readonly elapsedMs: number
}

export interface SettleEvidence {
  readonly renders: number
  readonly canvasMs: number
  readonly wallMs: number
}

export function settleCanvas(options: {
  readonly read: () => Promise<CanvasStats | undefined>
  readonly pause: () => Promise<void>
  readonly now?: () => number
  readonly label: string
  readonly budgetMs: number
}): Promise<SettleEvidence>
