export const SWATCH_COLORS: number[][]
export const SHEET_AT_REST_PCT: number
export const MIN_SWATCH_SHARE: number
export type SheetImage = { pageFrame: number | null; pct: number; swatch: number }
export type SheetFreshness =
  | { state: 'unverified'; reason: string }
  | { state: 'fresh' | 'stale'; windowPixels: number; judged: number; missing: number; leastSheetPixels: number }
export function judgeSheetFreshness(rows: SheetImage[], arrival: SheetImage, takeoverFrame: number | null): SheetFreshness
