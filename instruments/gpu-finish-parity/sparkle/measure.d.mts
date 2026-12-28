export interface Pixels {
  readonly width: number
  readonly height: number
  readonly data: ArrayLike<number>
}
export interface PixelBox {
  readonly x: number
  readonly y: number
  readonly w: number
  readonly h: number
}
export interface SparklePoint {
  readonly levels: number
  readonly x: number
  readonly y: number
}
export function luma(image: Pixels, x: number, y: number): number
export function blink(frames: readonly Pixels[], box: PixelBox, perPixel: number): SparklePoint & { readonly frame: number }
export function loneliest(image: Pixels, box: PixelBox): SparklePoint
export function change(a: Pixels, b: Pixels, box: PixelBox): number
