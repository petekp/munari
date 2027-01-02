export interface RosterMaterial {
  readonly name: string
  readonly runtime: string
  readonly needsBackdrop: boolean
}

export interface WorkloadRoster {
  readonly demos: readonly string[]
  readonly materials: readonly RosterMaterial[]
  readonly finishes: readonly string[]
}

export interface LedgerEntry {
  readonly kind: 'demo' | 'material' | 'finish'
  readonly id: string
}

export interface CoverageReport {
  readonly ok: boolean
  readonly missingDemos: readonly string[]
  readonly missingMaterials: readonly string[]
  readonly missingFinishes: readonly string[]
}

export function discoverWorkloadRoster(repoRoot: string): WorkloadRoster
export function checkLedgerCoverage(roster: WorkloadRoster, entries: readonly LedgerEntry[]): CoverageReport
