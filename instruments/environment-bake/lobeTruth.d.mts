type Direction = readonly [number, number, number]

interface Disc {
  readonly axis: Direction
  readonly radius: number
}

export interface LobeReading {
  readonly direction: Direction
  readonly roughness: number
}
export const LOBE_SCENE: { readonly inside: number; readonly outside: number }
export const WIDE_DISC: Disc
export const SMALL_DISC: Disc
export const SMOOTH_ROUGHNESS: readonly number[]
export function lobeReadings(faceSize: number): LobeReading[]
export function lobeLight(direction: Direction, roughness: number): number
