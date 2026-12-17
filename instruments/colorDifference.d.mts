export type Lab = readonly [number, number, number]

export function srgbToLab(rgb: readonly [number, number, number]): Lab
export function deltaE2000(first: Lab, second: Lab): number
export function compareImages(
  a: ArrayLike<number>,
  b: ArrayLike<number>,
  include?: (pixel: number) => boolean,
): { mean: number; max: number; count: number }
