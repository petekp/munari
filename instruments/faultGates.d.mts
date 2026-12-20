import type { DeclaredFault } from './faultReport.mjs'

export declare const faultGates: Readonly<
  Record<
    string,
    () => Promise<{
      readonly faultGate: {
        readonly script: string
        readonly faults: Readonly<Record<string, Omit<DeclaredFault, 'cases'> & { readonly cases?: readonly string[] }>>
      }
    }>
  >
>
