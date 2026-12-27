import { describe, expect, it } from 'vitest'
import type { SurfacePose } from './surfaceDom'
import { applyPixelSnap, applyStorePixelSnap, snapStorePose } from './surfacePixelSnap'

describe('applyPixelSnap', () => {
  const size = [200, 111.5] as const
  const viewportAt = (dpr: number, cameraX = 0, cameraY = 0) => ({ left: 0, top: 0, width: 800, height: 600, dpr, cameraX, cameraY, cameraZ: 1000 })
  const storeOf = (width: number, height: number) => ({ boxStore: () => [width, height] as const })
  const deviceBox = (pose: SurfacePose, dpr: number, cameraX = 0, cameraY = 0) => {
    const mag = 1000 / (1000 - pose.z)
    const width = size[0] * (pose.sx ?? 1) * mag * dpr
    const height = size[1] * (pose.sy ?? 1) * mag * dpr
    const centerX = 400 + cameraX + (pose.x - cameraX) * mag
    const centerY = 300 - cameraY - (pose.y - cameraY) * mag
    return { left: centerX * dpr - width / 2, top: centerY * dpr - height / 2, width, height }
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

  it.each([[0, 0], [130, -240]])('snaps a pose off the page plane at its own magnification, from a camera at %i, %i', (cameraX, cameraY) => {
    const pose = { x: 10.3, y: -20.6, z: 50, sx: 1, sy: 1 }
    const mag = 1000 / 950
    const store = storeOf(Math.round(size[0] * mag * 2), Math.round(size[1] * mag * 2))
    const snapped = deviceBox(applyPixelSnap(pose, true, size, viewportAt(2, cameraX, cameraY), store), 2, cameraX, cameraY)
    expect(snapped.width).toBeCloseTo(store.boxStore()[0], 9)
    expect(snapped.height).toBeCloseTo(store.boxStore()[1], 9)
    expect(snapped.left).toBeCloseTo(Math.round(snapped.left), 9)
    expect(snapped.top).toBeCloseTo(Math.round(snapped.top), 9)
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

describe('applyStorePixelSnap', () => {
  const box = { x: 1.25, y: 1.25, width: 200, height: 111.5 }
  const content = { box, store: [202, 113.5] as const }
  const viewport = { left: 0, top: 0, width: 800, height: 600, dpr: 2, cameraX: 0, cameraY: 0, cameraZ: 1000 }
  const store = { boxStore: () => [404, 227] as const }
  const boxCorner = (pose: SurfacePose) => [
    400 + pose.x - (box.width * (pose.sx ?? 1)) / 2,
    300 - pose.y - (box.height * (pose.sy ?? 1)) / 2,
  ] as const
  const poseAt = (left: number, top: number) => ({ x: left + box.width / 2 - 400, y: 300 - (top + box.height / 2), z: 0, sx: 1, sy: 1 })

  it('lands the store on the device grid and keeps the box at its sub-pixel phase in it', () => {
    const snapped = applyStorePixelSnap(poseAt(100.3, 50.8), true, [box.width, box.height], content, viewport, store)
    const [left, top] = boxCorner(snapped)
    expect(left).toBeCloseTo(100.25, 9)
    expect(top).toBeCloseTo(50.75, 9)
    expect(snapped.sx).toBeCloseTo(1, 9)
  })

  it('gives onFrame the same store snap for a pose it places itself', () => {
    const pose = poseAt(100.3, 50.8)
    const snap = snapStorePose(pose.x, pose.y, [box.width, box.height], content, viewport, store)
    const [left, top] = boxCorner({ ...pose, x: pose.x + snap.dx, y: pose.y + snap.dy })
    expect(left).toBeCloseTo(100.25, 9)
    expect(top).toBeCloseTo(50.75, 9)
  })
})
