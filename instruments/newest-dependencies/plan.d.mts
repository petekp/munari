export interface Release { name: string; from: string; to: string }
export function declaredRanges(manifests: Array<Record<string, Record<string, string>>>): Record<string, string>
export function isNewer(version: string, than: string): boolean
export function newerReleases(input: {
  ranges: Record<string, string>
  locked: (name: string) => string | undefined
  versionsIn: (name: string, range: string) => string[]
  served: (name: string, version: string) => Promise<boolean>
}): Promise<Release[]>
