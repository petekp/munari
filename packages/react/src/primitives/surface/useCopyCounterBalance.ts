// Copy counter balance hook — keeps a binding's dock balancing the counters
// of the copy in its capture root (copyCounterBalance.ts, decisions.md #128).

import { useIsoLayoutEffect } from '../useIsoLayoutEffect'
import { followCopyCounters } from './copyCounterBalance'

/** Balances the copy in `captureRoot` while it is not `liveRoot`; `enabled: false` for a binding with no copy beside live content. */
export function useCopyCounterBalance(dock: HTMLElement | null, captureRoot: HTMLElement | null, liveRoot: Element | null, enabled = true): void {
  useIsoLayoutEffect(() => {
    if (!enabled || !dock || !captureRoot) return
    return followCopyCounters(dock, captureRoot, () => liveRoot)
  }, [enabled, dock, captureRoot, liveRoot])
}
