// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { GpuGeometry } from './gpuGeometry'
import { createFrameTail, drawSurfaceFrame } from './gpuEngine'
import { raycastSurfaces } from './gpuSurfaceHit'
import { asGpu, makeTestSurface, stubRenderer } from './gpuTestDoubles'
import { getOrCreateGpuHost, hostInternals, type SurfaceFrame } from './host'
import type { Mat4 } from './math'
import { previousMeshesFor } from './previousMesh'
import { createPlaneGeometry, deformGpuGeometry } from './surfacePlane'

const LEFT = 100
const MIDDLE = 400
const RIGHT = 700

let animationFrames: FrameRequestCallback[] = []
let frameTime = 0
let scenes = 0

beforeEach(() => {
  animationFrames = []
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => animationFrames.push(callback))
  vi.spyOn(document, 'timeline', 'get').mockImplementation(() => asGpu<DocumentTimeline>({ currentTime: frameTime }))
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  document.body.replaceChildren()
})

function shiftedBy(x: number): Mat4 {
  return new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, 0, 0, 1])
}

function scene() {
  const host = getOrCreateGpuHost(`previous-mesh-${++scenes}`)
  const internal = hostInternals.get(host)
  if (!internal) throw new Error('The host has no internals')
  host.viewport.viewProj.set([1 / 800, 0, 0, 0, 0, 1 / 600, 0, 0, 0, 0, -1 / 1000, 0, 0, 0, 0.5, 1])
  host.viewport.invViewProj.set([800, 0, 0, 0, 0, 600, 0, 0, 0, 0, -1000, 0, 0, 0, 500, 1])
  host.viewport.cameraZ = 500
  host.viewport.width = 800
  host.viewport.height = 600
  const canvas = document.createElement('canvas')
  canvas.getBoundingClientRect = () => new DOMRect(0, 0, 800, 600)
  host.canvas = canvas
  const { renderer } = stubRenderer()
  host.renderer = renderer
  const plane = (columns: number) => createPlaneGeometry(renderer.device, 100, 100, columns)
  let geometry: GpuGeometry = plane(1)
  let world = shiftedBy(0)
  let pose = 0
  let bend = 0
  const element = document.createElement('div')
  host.registerSurface(makeTestSurface({
    id: 'card',
    element: () => element,
    geometry: () => geometry,
    worldMat: () => world,
    invWorldMat: () => shiftedBy(-(world[12] ?? 0)),
    tick(frame: SurfaceFrame) {
      frame.surfaceDrawOrder.add('card')
      world = shiftedBy(pose)
      deformGpuGeometry(geometry, [100, 100], (x, y) => ({ x: x + bend, y }), () => previousMeshesFor(renderer).beforeWrite('card'))
      return null
    },
  }))
  const settled = vi.fn()
  let anotherFrameComing = false
  internal.setScheduler(() => {}, () => anotherFrameComing)
  return {
    settled,
    keepMoving: () => { anotherFrameComing = true },
    draw: (canvasMoved = false) => drawSurfaceFrame(host, renderer, 16, 16, createFrameTail(), canvasMoved, settled),
    paint() {
      frameTime += 16
      for (const callback of animationFrames.splice(0)) callback(frameTime)
    },
    hits: () => [LEFT, MIDDLE, RIGHT].filter((x) => raycastSurfaces(host, x, 300)),
    bendBy: (x: number) => { bend = x },
    poseAt: (x: number) => { pose = x },
    replace(columns: number) { geometry = plane(columns) },
  }
}

describe('the mesh a pointer hits while a Surface moves', () => {
  it.each(['a deform', 'a pose'])('is the frame on screen until the browser shows the frame that %s moved', (cause) => {
    const { draw, paint, hits, bendBy, poseAt, settled } = scene()
    const moveTo = cause === 'a deform' ? bendBy : poseAt
    draw()
    paint()
    expect(hits()).toEqual([MIDDLE])

    moveTo(-300)
    draw()
    expect(hits()).toEqual([MIDDLE])
    paint()
    expect(hits()).toEqual([LEFT])
    expect(settled).toHaveBeenCalledTimes(1)

    moveTo(300)
    draw()
    expect(hits()).toEqual([LEFT])
    paint()
    moveTo(0)
    draw()
    expect(hits()).toEqual([RIGHT])
    paint()
    expect(hits()).toEqual([MIDDLE])
  })

  it('stays the frame on screen through a second draw before the browser shows the first', () => {
    const { draw, paint, hits, bendBy } = scene()
    draw()
    paint()
    bendBy(-300)
    draw()
    bendBy(300)
    draw()
    expect(hits()).toEqual([MIDDLE])
    paint()
    expect(hits()).toEqual([RIGHT])
  })

  it('stays the frame on screen when the moving Surface gets a mesh with more vertices', () => {
    const { draw, paint, hits, bendBy, replace, keepMoving } = scene()
    keepMoving()
    draw()
    paint()
    bendBy(-300)
    draw()
    replace(8)
    bendBy(300)
    draw()
    expect(hits()).toEqual([MIDDLE])
    paint()
    expect(hits()).toEqual([RIGHT])
    bendBy(-300)
    draw()
    expect(hits()).toEqual([RIGHT])
    paint()
    expect(hits()).toEqual([LEFT])
  })

  it('stays the frame on screen for an app that asks for its next frame before it draws', () => {
    const { draw, hits, bendBy, paint } = scene()
    const places = [0, -300, 300, -300, 300]
    const shown: number[][] = []
    const step = () => {
      const place = places.shift()
      if (place === undefined) return
      requestAnimationFrame(step)
      bendBy(place)
      draw()
    }
    requestAnimationFrame(step)
    for (let frame = 0; frame < 5; frame++) {
      paint()
      shown.push(hits())
    }
    expect(shown).toEqual([[MIDDLE], [MIDDLE], [LEFT], [RIGHT], [LEFT]])
    paint()
    paint()
    expect(hits()).toEqual([RIGHT])
  })

  it('is the latest frame when the canvas moved with the draw', () => {
    const { draw, paint, hits, poseAt } = scene()
    draw()
    paint()
    poseAt(-300)
    draw(true)
    expect(hits()).toEqual([LEFT])
  })
})
