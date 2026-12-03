export type ManualStage = 'tap' | 'last-card' | 'return' | 'finished'

export function nextManualStage(stage: ManualStage, state: {
  checked?: boolean
  lastCardVisible?: boolean
  atTop?: boolean
  settled?: boolean
}): ManualStage {
  if (stage === 'tap' && state.checked) return 'last-card'
  if (stage === 'last-card' && state.lastCardVisible) return 'return'
  if (stage === 'return' && state.atTop && state.settled) return 'finished'
  return stage
}
