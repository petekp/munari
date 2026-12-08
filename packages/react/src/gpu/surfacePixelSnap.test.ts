import { describe, expect, it } from 'vitest'
import type { SurfacePose } from './surfaceDom'
import { applyPixelSnap } from './surfacePixelSnap'

describe('applyPixelSnap', () => {
  const size = [200, 111.5] as const
  const viewportAt = (dpr: number) => ({ left: 0, top: 0, width: 800, height: 600, dpr, cameraZ: 1000 })
  const storeOf = (width: number, height: number) => ({ boxStore: () => [width, height] as const })
  const deviceBox = (pose: SurfacePose, dpr: number) => {
    const mag = 1000 / (1000 - pose.z)
    const width = size[0] * (pose.sx ?? 1) * mag * dpr
    const height = size[1] * (pose.sy ?? 1) * mag * dpr
    return { left: (400 + pose.x * mag) * dpr - width / 2, top: (300 - pose.y * mag) * dpr - height / 2, width, height }
  }

  it('pins a flat pose on the page plane to whole device pixels and its texel count', () => {
    const pose = { x: 10.3, y: -20.6, z: 0, sx: 1, sy: 1 }
    const snapped = deviceBox(applyPixelSnap(pose, true, size, viewportAt(2), storeOf(400, 223)), 2)
    expect(snapped.width).toBeCloseTo(400, 9)
    expect(snapped.height).toBeCloseTo(223, 9)
    expect(snapped.left).toBeCloseTo(Math.round(snapped.left), 9)
    expect(snapped.top).toBeCloseTo(Math.round(snapped.top), 9)
  })

  it('leaves a pose unchanged when its store holds another density than the device', () => {
    const pose = { x: 10.3, y: -20.6, z: 0, sx: 1, sy: 1 }
    expect(applyPixelSnap(pose, true, size, viewportAt(1.25), storeOf(300, 167))).toEqual(pose)
  })

  it('snaps a pose off the page plane at its own magnification', () => {
    const pose = { x: 10.3, y: -20.6, z: 50, sx: 1, sy: 1 }
    const mag = 1000 / 950
    const store = storeOf(Math.round(size[0] * mag * 2), Math.round(size[1] * mag * 2))
    const snapped = deviceBox(applyPixelSnap(pose, true, size, viewportAt(2), store), 2)
    expect(snapped.width).toBeCloseTo(store.boxStore()[0], 9)
    expect(snapped.height).toBeCloseTo(store.boxStore()[1], 9)
    expect(snapped.left).toBeCloseTo(Math.round(snapped.left), 9)
  })

  it('keeps an authored scale and pins the scaled footprint', () => {
    const pose = { x: 10.3, y: -20.6, z: 0, sx: 2, sy: 2 }
    const store = storeOf(800, 446)
    const result = applyPixelSnap(pose, true, size, viewportAt(2), store)
    const snapped = deviceBox(result, 2)
    expect(snapped.width).toBeCloseTo(800, 9)
    expect(snapped.height).toBeCloseTo(446, 9)
    expect(result.sx).toBeCloseTo(2, 2)
  })

  it('leaves a pose off the page plane unchanged when its store holds the page-plane density', () => {
    const pose = { x: 10.3, y: -20.6, z: 50, sx: 1, sy: 1 }
    expect(applyPixelSnap(pose, true, size, viewportAt(2), storeOf(400, 223))).toEqual(pose)
  })
})
