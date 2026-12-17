import { describe, expect, it, vi } from 'vitest'
import * as THREE from 'three'
import { claimEnvironment, type ClaimRequest } from './environmentClaims'

function request(beforeAnyDraw: boolean, overrides: Partial<ClaimRequest> = {}) {
  const texture = new THREE.Texture()
  const free = vi.fn()
  const onCoverChange = vi.fn()
  return { texture, free, onCoverChange, request: { texture, beforeAnyDraw, free, onCoverChange, ...overrides } }
}

describe('a claim on a scene environment', () => {
  it('is shown at once on an empty scene before any draw, and after its first bake otherwise', () => {
    const early = new THREE.Scene()
    const a = request(true)
    claimEnvironment(early, a.request)
    expect(early.environment).toBe(a.texture)

    const drawn = new THREE.Scene()
    const b = request(false)
    const claim = claimEnvironment(drawn, b.request)
    expect(drawn.environment).toBeNull()
    claim.baked()
    expect(drawn.environment).toBe(b.texture)
  })

  it('keeps a released claim shown until the claim replacing it bakes, then frees it', () => {
    const scene = new THREE.Scene()
    const old = request(false)
    const oldClaim = claimEnvironment(scene, old.request)
    oldClaim.baked()
    const next = request(false)
    const nextClaim = claimEnvironment(scene, next.request)
    oldClaim.release()
    expect(scene.environment).toBe(old.texture)
    expect(old.free).not.toHaveBeenCalled()
    nextClaim.baked()
    expect(scene.environment).toBe(next.texture)
    expect(old.free).toHaveBeenCalledTimes(1)
  })

  it('shows the older sibling when the newer one, assigned before any draw, unmounts', () => {
    const scene = new THREE.Scene()
    const older = request(true)
    const olderClaim = claimEnvironment(scene, older.request)
    const newer = request(true)
    const newerClaim = claimEnvironment(scene, newer.request)
    expect(scene.environment).toBe(newer.texture)
    expect(olderClaim.covered).toBe(true)
    newerClaim.release()
    expect(scene.environment).toBe(older.texture)
    expect(olderClaim.covered).toBe(false)
    expect(older.onCoverChange).toHaveBeenCalledTimes(2)
    expect(newer.free).toHaveBeenCalledTimes(1)
  })

  it('keeps the newer sibling shown after it unmounts until the covered older one bakes', () => {
    const scene = new THREE.Scene()
    const older = request(true)
    const olderClaim = claimEnvironment(scene, older.request)
    const newer = request(true)
    const newerClaim = claimEnvironment(scene, newer.request)
    newerClaim.baked()
    expect(olderClaim.covered).toBe(true)
    newerClaim.release()
    expect(scene.environment).toBe(newer.texture)
    expect(olderClaim.covered).toBe(false)
    expect(newer.free).not.toHaveBeenCalled()
    olderClaim.baked()
    expect(scene.environment).toBe(older.texture)
    expect(newer.free).toHaveBeenCalledTimes(1)
  })

  it('keeps the newer sibling shown after it unmounts until an older one assigned after its first bake bakes', () => {
    const scene = new THREE.Scene()
    const older = request(false)
    const olderClaim = claimEnvironment(scene, older.request)
    const newer = request(false)
    const newerClaim = claimEnvironment(scene, newer.request)
    newerClaim.baked()
    newerClaim.release()
    expect(scene.environment).toBe(newer.texture)
    expect(olderClaim.covered).toBe(false)
    olderClaim.baked()
    expect(scene.environment).toBe(older.texture)
  })

  it('shows the newest baked claim once it bakes, while an older replacement of the released one has not', () => {
    const scene = new THREE.Scene()
    const first = request(false)
    const firstClaim = claimEnvironment(scene, first.request)
    firstClaim.baked()
    const second = request(false)
    claimEnvironment(scene, second.request)
    const third = request(false)
    const thirdClaim = claimEnvironment(scene, third.request)
    firstClaim.release()
    expect(scene.environment).toBe(first.texture)
    thirdClaim.baked()
    expect(scene.environment).toBe(third.texture)
    expect(first.free).toHaveBeenCalledTimes(1)
  })

  it('falls back to the newest baked claim when a newer first bake fails', () => {
    const scene = new THREE.Scene()
    const older = request(false)
    const olderClaim = claimEnvironment(scene, older.request)
    olderClaim.baked()
    const newer = request(false)
    const newerClaim = claimEnvironment(scene, newer.request)
    newerClaim.failed()
    expect(scene.environment).toBe(older.texture)
    expect(olderClaim.showsBake).toBe(true)
    expect(newerClaim.showsBake).toBe(false)
  })

  it('restores the value the scene had before its first claim once every claim is released, in either order', () => {
    for (const order of [[0, 1], [1, 0]]) {
      const scene = new THREE.Scene()
      const original = new THREE.Texture()
      scene.environment = original
      const made = [request(false), request(false)]
      const claims = made.map((entry) => claimEnvironment(scene, entry.request))
      for (const claim of claims) claim.baked()
      for (const index of order) claims[index]?.release()
      expect(scene.environment).toBe(original)
      for (const entry of made) expect(entry.free).toHaveBeenCalledTimes(1)
    }
  })

  it('frees an unbaked claim released in a chain at once and keeps the shown one for the newest', () => {
    const scene = new THREE.Scene()
    const first = request(false)
    const firstClaim = claimEnvironment(scene, first.request)
    firstClaim.baked()
    const second = request(false)
    const secondClaim = claimEnvironment(scene, second.request)
    firstClaim.release()
    const third = request(false)
    const thirdClaim = claimEnvironment(scene, third.request)
    secondClaim.release()
    expect(second.free).toHaveBeenCalledTimes(1)
    expect(scene.environment).toBe(first.texture)
    thirdClaim.baked()
    expect(scene.environment).toBe(third.texture)
    expect(first.free).toHaveBeenCalledTimes(1)
  })

  it('does not assign at once over a value the app set', () => {
    const scene = new THREE.Scene()
    const original = new THREE.Texture()
    scene.environment = original
    const entry = request(true)
    claimEnvironment(scene, entry.request)
    expect(scene.environment).toBe(original)
  })
})
