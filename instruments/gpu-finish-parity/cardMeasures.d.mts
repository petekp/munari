import type { Pixels } from './sparkle/measure.mjs'

export interface CardLight {
  readonly mean: number
  readonly peak: number
  readonly brightShare: number
}
export interface CardGap {
  readonly mean: number
  readonly p95: number
  readonly max: number
  readonly first: CardLight
  readonly second: CardLight
}
export function compareCards(
  a: Pixels,
  b: Pixels,
  box: { readonly left: number; readonly top: number; readonly width: number; readonly height: number },
  scale: number,
): CardGap
