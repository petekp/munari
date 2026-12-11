import type { SourcePatch } from '../sourcePatches.mjs'
import type { FaultDefinition } from './faultVerdict.ts'
export const faults: Readonly<Record<string, FaultDefinition & { readonly about: string; readonly levels?: number }>>
export const compiledCornerMask: string
export const sourcePatches: SourcePatch[]
