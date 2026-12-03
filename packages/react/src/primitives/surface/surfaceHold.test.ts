import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { createBuiltLooks, type Look } from './surfaceHold'

const look = (keys: readonly string[]): Look => ({ key: keys.join(), objectStateKey: '', signature: '', materials: [new THREE.MeshBasicMaterial()], keys, built: false })

describe('createBuiltLooks', () => {
  it('counts a finished look until it is released', () => {
    const looks = createBuiltLooks()
    const kept = look(['a', 'b'])
    looks.add(kept)
    expect(looks.has(['a', 'b'])).toBe(true)
    looks.release(kept)
    expect(looks.has(['a'])).toBe(false)
  })

  it('does not count a look released before its builds finished', () => {
    const looks = createBuiltLooks()
    const released = look(['a'])
    looks.release(released)
    looks.add(released)
    expect(looks.has(['a'])).toBe(false)
  })
})
