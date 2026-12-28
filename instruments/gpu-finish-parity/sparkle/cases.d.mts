import type { PixelBox } from './measure.mjs'

export interface SparkleRow {
  readonly page: string
  readonly preset: string
  readonly scale: number
  readonly sweep: string
  readonly blink: { readonly levels: number } | null
  readonly lone: { readonly levels: number }
}
export interface SweepPlan {
  readonly segments: string
  readonly box: PixelBox
  readonly perPixel: number | null
  readonly frames: readonly (readonly [shape: string, degrees: number, lamp: number])[]
}
export const SMOOTH_FINISHES: readonly string[]
export const SWEEPS: Readonly<Record<'flat' | 'steep' | 'bent' | 'wide', (scale: number) => SweepPlan>>
export function compareSparkle(
  after: readonly SparkleRow[],
  before: readonly SparkleRow[] | null,
): readonly { readonly than: string; readonly row: SparkleRow; readonly against: SparkleRow }[]
