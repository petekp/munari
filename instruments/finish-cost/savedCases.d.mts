export interface MeasuredCase {
  measuredAt: string
  pictureLevels: number
  loads: Record<string, { ms: number; passes: number }>[][]
}
export function savedCases(root: string, conditions: Record<string, string | number>): {
  folder: string
  read(label: string): MeasuredCase | null
  save(label: string, measured: MeasuredCase): void
}
