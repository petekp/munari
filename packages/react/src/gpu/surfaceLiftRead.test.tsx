// @vitest-environment happy-dom

import { createElement } from 'react'
import { flushSync } from 'react-dom'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { setCaptureEngine, type CrossingPhase } from '@munari/core'
import { getOrCreateGpuHost, hostInternals, type GpuHost, type SurfaceFrame } from './host'
import { stubRenderer } from './gpuTestDoubles'
import { Surface } from './Surface'
import { makeCrossingTestCapture, makeCrossingTestEngine } from './surfaceCrossingTestEngine'
import { tickSurfaces } from './gpuEngine'

const roots: Root[] = []
let capture: ReturnType<typeof makeCrossingTestCapture>['capture']

beforeEach(() => {
  const fixture = makeCrossingTestCapture(vi.fn())
  capture = fixture.capture
  setCaptureEngine(fixture.engine)
})

afterEach(() => {
  for (const root of roots.splice(0)) flushSync(() => root.unmount())
  setCaptureEngine(null)
  document.body.replaceChildren()
})

function mountSurface(canvasId: string) {
  const host = getOrCreateGpuHost(canvasId)
  const internal = hostInternals.get(host)
  if (!internal) throw new Error('The test canvas has no host')
  const scene = { uploadedRead: 1 }
  const engine = makeCrossingTestEngine({
    onUpload() {}, uploaded: () => true, uploadedGen: () => scene.uploadedRead, uploadedRead: () => scene.uploadedRead,
  })
  const phases: CrossingPhase[] = []
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  roots.push(root)
  const show = (inScene: boolean) => flushSync(() => root.render(createElement(Surface, {
    canvasId, inScene, size: [120, 80], onFrame: (frame) => { phases.push(frame.phase) },
  }, createElement('div', null, 'Card'))))
  let elapsed = 0
  const frames = (count: number) => {
    for (let i = 0; i < count; i++) {
      elapsed += 16
      for (const surface of internal.surfaces.values()) {
        const frame: SurfaceFrame = { dtMs: 16, elapsedMs: elapsed, nowMs: elapsed, viewport: host.viewport, items: [], surfaceDrawOrder: new Set(), drewColor: new Set(), runsOnFrame: false, showsCamera: false, usesKeyLight: false }
        tickSurfaces(frame, [surface])
        for (const item of frame.items) item.onPassComplete?.({ colorWritten: item.colorWrite, triangles: 2 })
      }
    }
    return phases.at(-1)
  }
  const attach = (renderer: NonNullable<GpuHost['renderer']>) => {
    internal.setEngine(engine)
    host.renderer = renderer
  }
  const detach = () => {
    host.renderer = null
    internal.setEngine(null)
  }
  return { internal, scene, show, frames, attach, detach }
}

it('keeps the page through a lift that starts when the canvas becomes ready until the scene uploads a read taken after the lift began', () => {
  const surface = mountSurface('lift-read-ready')
  capture.painted = true
  capture.paintCount = 1
  surface.show(true)
  try {
    capture.paintCount = 3
    surface.scene.uploadedRead = 2
    surface.attach(stubRenderer().renderer)
    flushSync(() => {
      for (const listener of surface.internal.readyListeners) listener()
    })
    expect(surface.frames(6)).toBe('lifting')
    surface.scene.uploadedRead = 3
    expect(surface.frames(3)).toBe('gl')
  } finally {
    surface.detach()
  }
})

it('keeps the page through a lift requested on a ready canvas until the scene uploads a read taken after the lift began', () => {
  const surface = mountSurface('lift-read-request')
  capture.painted = true
  capture.paintCount = 1
  surface.attach(stubRenderer().renderer)
  try {
    surface.show(false)
    capture.paintCount = 3
    surface.scene.uploadedRead = 2
    surface.show(true)
    expect(surface.frames(6)).toBe('lifting')
    surface.scene.uploadedRead = 3
    expect(surface.frames(3)).toBe('gl')
  } finally {
    surface.detach()
  }
})
