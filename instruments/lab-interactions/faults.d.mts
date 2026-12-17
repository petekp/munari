import type { DeclaredFault } from '../faultReport.mjs'

export declare const faultGate: {
  readonly script: string
  readonly faults: Readonly<Record<string, DeclaredFault>>
}
