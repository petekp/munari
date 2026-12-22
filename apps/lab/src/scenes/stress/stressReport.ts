// Stress report — what the page tells the dev server about a run.
// stressResultsPlugin.ts saves each report. A built page has no dev server and
// sends nothing.

import type { StressEngine, StressSectionResult } from './stressHarness.ts'
import type { StressSectionId } from './stressCoverage.ts'

export const STRESS_REPORT_EVENT = 'munari:stress-report'

export interface StressRun {
  readonly engine: StressEngine
  readonly pressure: number
  /** The section now running, or null once the run has ended. */
  readonly runningSection: StressSectionId | null
  readonly results: readonly StressSectionResult[]
}

export interface StressReport extends StressRun {
  readonly userAgent: string
  readonly devicePixelRatio: number
  readonly windowHasFocus: boolean
}

export function reportRun(run: StressRun): void {
  const report: StressReport = {
    ...run,
    userAgent: navigator.userAgent,
    devicePixelRatio: window.devicePixelRatio,
    windowHasFocus: document.hasFocus(),
  }
  import.meta.hot?.send(STRESS_REPORT_EVENT, report)
}
