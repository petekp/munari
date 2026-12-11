// @vitest-environment happy-dom

import { createElement } from 'react'
import { flushSync } from 'react-dom'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setCaptureEngine } from '@munari/core'
import { getOrCreateGpuHost, hostInternals, type RegisteredSurface, type SurfaceFrame, type ViewportState } from './host'
import { stubRenderer } from './gpuTestDoubles'
import { Surface } from './Surface'
import { makeCrossingTestCapture, makeCrossingTestEngine } from './surfaceCrossingTestEngine'

function drawItemsAt(surface: RegisteredSurface, viewport: ViewportState, elapsedMs: number) {
  const frame: SurfaceFrame = { dtMs: 16, elapsedMs, nowMs: elapsedMs, viewport, items: [], surfaceDrawOrder: new Map(), usesViewport: false, usesKeyLight: false }
  surface.tick(frame)
  return frame.items
}

describe('a /gpu Surface whose canvasId changes', () => {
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

  it.each([
    ['a canvas that draws it', 'draws'],
    ['a canvas with no renderer', 'no-renderer'],
    ['a canvas while leaving the scene', 'leaves'],
  ] as const)('shows the page of a lifted Surface whose canvasId moves it to %s until that canvas draws it', (_label, target) => {
    const container = document.createElement('div')
    document.body.append(container)
    const root = createRoot(container)
    roots.push(root)
    const hostA = getOrCreateGpuHost('move-lifted-a-' + target)
    const hostB = getOrCreateGpuHost('move-lifted-b-' + target)
    const intA = hostInternals.get(hostA)
    const intB = hostInternals.get(hostB)
    if (!intA || !intB) throw new Error('The test canvases have no hosts')
    const engine = makeCrossingTestEngine()
    intA.setEngine(engine)
    intB.setEngine(engine)
    hostA.renderer = stubRenderer().renderer
    hostB.renderer = target === 'no-renderer' ? null : stubRenderer().renderer
    capture.drawTrailsPaint = false
    capture.painted = true
    capture.paintCount = 1
    const show = (canvasId: string, inScene: boolean) => flushSync(() => {
      root.render(createElement(Surface, { canvasId, inScene, size: [120, 80] }, createElement('div', null, 'Moving')))
    })
    let elapsed = 0
    const drawOn = (internal: typeof intA, host: typeof hostA) => {
      const surface = [...internal.surfaces.values()][0]
      if (!surface) return null
      elapsed += 16
      const [item] = drawItemsAt(surface, host.viewport, elapsed)
      item?.onPassComplete?.({ colorWritten: item.colorWrite, triangles: 2 })
      return item ?? null
    }
    try {
      show(hostA.id, true)
      const slot = container.querySelector<HTMLElement>('[data-gpu-page-slot]')
      if (!slot) throw new Error('The Surface did not mount its page slot')
      for (let i = 0; i < 40 && slot.style.visibility !== 'hidden'; i++) drawOn(intA, hostA)
      expect(slot.style.visibility).toBe('hidden')

      show(hostB.id, target !== 'leaves')
      expect(slot.style.visibility).toBe('')
      expect(slot.inert).toBe(false)
      expect(intA.surfaces.size).toBe(0)
      if (target !== 'draws') return
      let colored = false
      for (let i = 0; i < 200 && hostB.workClaims() > 0; i++) colored = Boolean(drawOn(intB, hostB)?.colorWrite) || colored
      expect(colored).toBe(true)
      expect(slot.style.visibility).toBe('hidden')
    } finally {
      hostA.renderer = null
      hostB.renderer = null
      intA.setEngine(null)
      intB.setEngine(null)
    }
  })
})
