// Environment source — what a baked environment is made from, its options,
// and whether a texture source can be drawn yet.
//
// The law: options are checked before any GPU work, and a texture source
// that has no image yet is pending, never baked. three fires no event when
// an image loads, so the caller says when to try again. A texture baked
// with no image would draw an empty atlas that every material then keeps.
//
// Ownership: the types and their checks. environmentBaker.ts bakes them.

import type * as THREE from 'three'

export type EnvironmentSource =
  | { readonly kind: 'equirect'; readonly texture: THREE.Texture }
  | { readonly kind: 'cube'; readonly texture: THREE.CubeTexture }
  | {
      readonly kind: 'scene'
      readonly scene: THREE.Scene
      /** Read at each bake. Default the origin. */
      readonly position?: THREE.Vector3
      /** Default 0.1 and 100, as three's `fromScene`. 0 < near < far. */
      readonly near?: number
      readonly far?: number
    }

export type EnvironmentFaceSize = 16 | 32 | 64 | 128 | 256

export interface EnvironmentBakeOptions {
  /**
   * Face size of the sharpest level, the atlas's capacity. With three's
   * filter it also sets the blur of each level. The sharpest roughness it
   * serves before reading level 0: 16: 0.21, 32: 0.152, 64: 0.108,
   * 128: 0.076, 256: 0.054. Default 256.
   */
  readonly faceSize?: EnvironmentFaceSize
  /**
   * Extra blur, three's `fromScene` sigma, in radians, from 0 to π.
   * Softens hard-edged synthetic rooms; 0.04 is a typical value.
   * Default 0.
   */
  readonly blurRadians?: number
}

/** A texture source has no drawable image. */
export class EnvironmentSourceError extends Error {
  override readonly name = 'EnvironmentSourceError'
}

const FACE_SIZES: readonly number[] = [16, 32, 64, 128, 256]

export interface CheckedBakeOptions {
  readonly faceSize: EnvironmentFaceSize
  readonly blurRadians: number
}

function isFaceSize(value: number): value is EnvironmentFaceSize {
  return FACE_SIZES.includes(value)
}

/** The options with their defaults. Throws RangeError for a value out of range. */
export function checkBakeOptions(options: EnvironmentBakeOptions): CheckedBakeOptions {
  const faceSize = options.faceSize ?? 256
  if (!isFaceSize(faceSize)) throw new RangeError(`faceSize must be 16, 32, 64, 128 or 256, not ${faceSize}`)
  const blurRadians = options.blurRadians ?? 0
  // three clamps its sigma to π (PMREMGenerator.js _blur).
  if (!Number.isFinite(blurRadians) || blurRadians < 0 || blurRadians > Math.PI) throw new RangeError(`blurRadians must be from 0 to π, not ${blurRadians}`)
  return { faceSize, blurRadians }
}

export interface SceneClip {
  readonly near: number
  readonly far: number
}

/** A scene source's clip planes with their defaults. Throws RangeError unless 0 < near < far, both finite. */
export function checkSceneClip(source: EnvironmentSource): SceneClip {
  if (source.kind !== 'scene') return { near: 0.1, far: 100 }
  const near = source.near ?? 0.1
  const far = source.far ?? 100
  const ordered = Number.isFinite(near) && Number.isFinite(far) && near > 0 && near < far
  if (!ordered) throw new RangeError(`near and far must be finite with 0 < near < far, not ${near} and ${far}`)
  return { near, far }
}

interface ImageSize {
  readonly width: number
  readonly height: number
}

const hasGlobal = (name: string) => name in globalThis

function mediaSize(image: HTMLImageElement | HTMLVideoElement): ImageSize | null {
  if (image instanceof HTMLImageElement) return image.complete ? { width: image.naturalWidth, height: image.naturalHeight } : null
  return image.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA ? { width: image.videoWidth, height: image.videoHeight } : null
}

/**
 * The size of each image `texture` holds, one for a flat texture and six
 * for a cube, or null for an image three cannot upload yet.
 */
function imageSizes(texture: THREE.Texture): readonly (ImageSize | null)[] {
  const held: unknown = texture.image
  const entries: readonly unknown[] = Array.isArray(held) ? held : [held]
  const hasDom = hasGlobal('HTMLElement')
  const sizes: (ImageSize | null)[] = []
  for (const entry of entries) {
    // An HDR cube's faces are DataTextures (PMREMGenerator.js _setSizeFromTexture).
    const image: unknown = entry instanceof Object && 'isDataTexture' in entry && 'image' in entry ? entry.image : entry
    const isMedia = hasDom && (image instanceof HTMLImageElement || image instanceof HTMLVideoElement)
    const isSized = (hasDom && image instanceof HTMLCanvasElement) || (hasGlobal('ImageBitmap') && image instanceof ImageBitmap) || (hasGlobal('OffscreenCanvas') && image instanceof OffscreenCanvas)
    if (isMedia) sizes.push(mediaSize(image))
    else if (isSized) sizes.push(image)
    // A DataTexture's image: { data, width, height }.
    else if (image instanceof Object && 'data' in image && 'width' in image && 'height' in image) sizes.push(image.data ? { width: Number(image.width), height: Number(image.height) } : null)
    else sizes.push(null)
  }
  return sizes
}

/** Whether three can draw `texture` now. A cube texture needs all six faces. */
export function textureIsDrawable(texture: THREE.Texture): boolean {
  if (texture.isRenderTargetTexture) return true
  if ('isCompressedTexture' in texture && texture.isCompressedTexture === true) return texture.mipmaps !== undefined && texture.mipmaps.length > 0
  const sizes = imageSizes(texture)
  const isCube = 'isCubeTexture' in texture && texture.isCubeTexture === true
  return sizes.length === (isCube ? 6 : 1) && sizes.every((size) => size !== null && size.width > 0 && size.height > 0)
}

/** Whether a source can be baked now: a scene always, a texture once it has an image. */
export function sourceIsDrawable(source: EnvironmentSource): boolean {
  return source.kind === 'scene' || textureIsDrawable(source.texture)
}

/** Whether two sources are the same: the same kind and the same scene or texture. */
export function sameSource(a: EnvironmentSource, b: EnvironmentSource): boolean {
  if (a.kind === 'scene' || b.kind === 'scene') return a.kind === 'scene' && b.kind === 'scene' && a.scene === b.scene
  return a.kind === b.kind && a.texture === b.texture
}
