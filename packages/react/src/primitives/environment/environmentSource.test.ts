import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { checkBakeOptions, checkSceneClip, sameSource, textureIsDrawable } from './environmentSource'

const pixels = () => new THREE.DataTexture(new Uint8Array(4), 1, 1)

describe('environment bake options', () => {
  it('defaults to face size 256 and no blur', () => {
    expect(checkBakeOptions({})).toEqual({ faceSize: 256, blurRadians: 0 })
  })

  it('rejects a face size outside the union, a blur outside 0 to π, and clip planes out of order', () => {
    expect(() => checkBakeOptions(JSON.parse('{"faceSize":48}'))).toThrow(RangeError)
    expect(() => checkBakeOptions({ blurRadians: -0.01 })).toThrow(RangeError)
    expect(() => checkBakeOptions({ blurRadians: Math.PI + 0.01 })).toThrow(RangeError)
    expect(() => checkBakeOptions({ blurRadians: Number.NaN })).toThrow(RangeError)
    const scene = new THREE.Scene()
    expect(() => checkSceneClip({ kind: 'scene', scene, near: 0 })).toThrow(RangeError)
    expect(() => checkSceneClip({ kind: 'scene', scene, near: 5, far: 5 })).toThrow(RangeError)
    expect(checkSceneClip({ kind: 'scene', scene })).toEqual({ near: 0.1, far: 100 })
  })
})

describe('whether a texture source can be drawn', () => {
  it('needs an image with a size, all six cube faces, and a compressed texture\'s mip levels', () => {
    expect(textureIsDrawable(new THREE.Texture())).toBe(false)
    expect(textureIsDrawable(pixels())).toBe(true)
    expect(textureIsDrawable(new THREE.DataTexture(null, 0, 0))).toBe(false)
    expect(textureIsDrawable(new THREE.CubeTexture(Array.from({ length: 6 }, pixels)))).toBe(true)
    expect(textureIsDrawable(new THREE.CubeTexture(Array.from({ length: 5 }, pixels)))).toBe(false)
    expect(textureIsDrawable(new THREE.CompressedTexture([], 4, 4))).toBe(false)
    expect(textureIsDrawable(new THREE.RenderTarget(4, 4).texture)).toBe(true)
  })

  it('treats sources with the same kind and object as the same source', () => {
    const texture = pixels()
    expect(sameSource({ kind: 'equirect', texture }, { kind: 'equirect', texture })).toBe(true)
    expect(sameSource({ kind: 'equirect', texture }, { kind: 'equirect', texture: pixels() })).toBe(false)
    const scene = new THREE.Scene()
    expect(sameSource({ kind: 'scene', scene, near: 1 }, { kind: 'scene', scene })).toBe(true)
  })
})
