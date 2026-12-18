// FrameSurface gate color fixtures and types — distinct 4-stripe RGB
// palettes per generation so canvas readbacks distinguish each uploaded frame.

export type RGB = readonly [number, number, number]
export type GateBackend = 'webgpu' | 'webgl2'

/** Whatever the platform threw, as an Error. A catch is a boundary: the
 *  gate reports failures with a message and a stack, so the normalizing
 *  happens once, here. */
export function asError(cause: unknown): Error {
  return cause instanceof Error ? cause : new Error(String(cause))
}

/** The backend a renderer started; three falls back to WebGL 2 with only a warning. */
export function backendOf(renderer: { readonly backend: object }): GateBackend | null {
  const backend = renderer.backend
  if ('isWebGPUBackend' in backend && backend.isWebGPUBackend === true) return 'webgpu'
  if ('isWebGLBackend' in backend && backend.isWebGLBackend === true) return 'webgl2'
  return null
}

export const FIRST_0: readonly RGB[] = [
  [32, 64, 96],
  [128, 96, 64],
  [200, 150, 100],
  [16, 200, 240],
]
export const FIRST_1: readonly RGB[] = [
  [40, 40, 40],
  [80, 80, 80],
  [120, 120, 120],
  [160, 160, 160],
]
export const FIRST_2: readonly RGB[] = [
  [240, 30, 90],
  [60, 180, 110],
  [130, 70, 220],
  [210, 210, 40],
]
export const SECOND_0: readonly RGB[] = [
  [18, 118, 218],
  [224, 88, 44],
  [72, 212, 152],
  [186, 52, 196],
]
export const SECOND_1: readonly RGB[] = [
  [35, 55, 75],
  [95, 115, 135],
  [155, 175, 195],
  [215, 225, 235],
]
export const SECOND_2: readonly RGB[] = [
  [12, 232, 122],
  [242, 112, 32],
  [92, 42, 232],
  [202, 182, 62],
]
export const SECOND_3: readonly RGB[] = [
  [31, 61, 91],
  [121, 151, 181],
  [211, 41, 71],
  [101, 221, 141],
]
export const SECOND_4: readonly RGB[] = [
  [250, 80, 20],
  [20, 210, 160],
  [150, 40, 240],
  [70, 130, 220],
]
export const SECOND_5: readonly RGB[] = [
  [47, 77, 107],
  [137, 167, 197],
  [227, 57, 87],
  [117, 237, 157],
]
export const SECOND_6: readonly RGB[] = [
  [24, 144, 224],
  [234, 94, 54],
  [84, 224, 164],
  [194, 64, 204],
]
export const SECOND_7: readonly RGB[] = [
  [53, 83, 113],
  [143, 173, 203],
  [233, 63, 93],
  [123, 243, 163],
]
export const SECOND_8: readonly RGB[] = [
  [226, 36, 126],
  [46, 196, 116],
  [136, 76, 226],
  [216, 206, 46],
]
