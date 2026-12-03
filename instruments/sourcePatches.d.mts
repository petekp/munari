export interface PatchContext {
  completeDrawModule?: string
  staleGpu?: boolean
  staleGpuControl?: boolean
  fault?: string | true
  [option: string]: unknown
}

export interface SourceEdit {
  marker: string
  replacement?: string
  replacementFor?: (context: PatchContext) => string
  count?: number
  when?: (context: PatchContext) => boolean
}

export interface SourcePatch {
  probe: string
  file: string
  served?: boolean
  prefix?: string
  prefixFor?: (context: PatchContext) => string
  edits: SourceEdit[]
}

export function patchesForFile(patches: readonly SourcePatch[], id: string): SourcePatch[]
export function patchProblems(
  patch: SourcePatch,
  source: string,
  context?: PatchContext,
  options?: { ignoreWhen?: boolean },
): { text: string; problems: string[] }
export function applySourcePatches(patches: readonly SourcePatch[], id: string, source: string, context?: PatchContext): string | null
export function sourcePatchPlugin(
  name: string,
  patches: readonly SourcePatch[],
  context?: () => PatchContext,
): { name: string; enforce: 'pre'; transform(source: string, id: string): string | null }
