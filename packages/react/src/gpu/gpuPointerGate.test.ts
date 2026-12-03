// @vitest-environment happy-dom
// WebGPU pointer gate, lifting retention & native route — verifies page-resident
// `'lifting'` snapshots, Stage-2 focus/selection preservation without moveBefore,
// foreign drag silence and lazy
// `pointerRoute="auto"` handoffs.

import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  ACTIVE_ATTR,
  clearPointerState,
  HOVER_ATTR,
  seedHoverFromPage,
  setCaptureEngine,
  type CaptureEngine,
} from '@munari/core'
import { getOrCreateGpuHost, hostInternals, type RegisteredSurface } from './host'
import { installPointerGate } from './gpuPointerGate'
import {
  registerPointerLifecycleBridge,
  reparentLiveDom,
  syncLiftingSnapshot,
} from './surfaceDomHold'
import { createSurfaceHoldState } from './surfaceResources'
import { presentedVideosRefusal } from './surfaceVideoSnapshot'

function makeTestSurface(
  overrides: Partial<RegisteredSurface> & { readonly element: () => HTMLElement },
): RegisteredSurface {
  const identity = () => new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1])
  // SAFETY: stub GPU buffers are never bound to WebGPU during raycast/pose unit tests.
  const stubBuf = {} as GPUBuffer
  const stubGeo = {
    positions: new Float32Array([-50, -50, 0, 50, -50, 0, 50, 50, 0, -50, 50, 0]),
    uvs: new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]),
    indices: new Uint32Array([0, 1, 2, 0, 2, 3]),
    vertexCount: 4,
    indexCount: 6,
    posBuffer: stubBuf,
    uvBuffer: stubBuf,
    indexBuffer: stubBuf,
    extraBuffers: new Map(),
    bounds: { minX: -50, minY: -50, minZ: 0, maxX: 50, maxY: 50, maxZ: 0 },
    updatePositions() {},
    setExtraAttribute() {},
    dispose() {},
  }
  return {
    id: 's1',
    pointerEvents: () => 'geometry',
    pointerRoute: () => 'relay',
    exclusive: () => true,
    deformed: () => false,
    hears: () => true,
    sourceHost: () => null,
    captureRoot: overrides.element,
    pageEl: () => null,
    size: () => [100, 100],
    radii: () => [0, 0, 0, 0],
    geometry: () => stubGeo,
    worldMat: identity,
    invWorldMat: identity,
    onRendererLost() {},
    tick: () => null,
    ...overrides,
  }
}

describe('WebGPU pointer gate & reparent handoff', () => {
  afterEach(() => {
    registerPointerLifecycleBridge({ onEnterCapture() {}, onLeaveCapture() {}, onClearCapture() {} })
    setCaptureEngine(null)
    vi.restoreAllMocks()
    document.body.replaceChildren()
  })

  it('keeps liveNode interactive on the page during lifting and preserves focus/selection at Stage-2 without moveBefore', () => {
    const pageNode = document.createElement('div')
    const captureRoot = document.createElement('div')
    const liveNode = document.createElement('div')
    const input = document.createElement('input')
    input.value = 'hello'
    const btn = document.createElement('button')
    liveNode.append(input, btn)
    pageNode.append(liveNode)
    document.body.append(pageNode, captureRoot)

    input.focus()
    input.setSelectionRange(1, 4)

    const origMatches = Element.prototype.matches
    vi.spyOn(Element.prototype, 'matches').mockImplementation(function mockMatches(this: Element, sel: string) {
      if (this === btn && (sel === ':hover' || sel === ':active')) return true
      if (this === liveNode && sel === ':hover') return true
      return origMatches.call(this, sel)
    })

    const calls: string[] = []
    registerPointerLifecycleBridge({
      onEnterCapture(node) {
        expect(node.parentElement).toBe(pageNode)
        calls.push('enterCapture')
      },
      onLeaveCapture(_live, page, reparentToPage) {
        expect(liveNode.parentElement).toBe(captureRoot)
        reparentToPage()
        expect(liveNode.parentElement).toBe(page)
        calls.push('leaveCapture')
      },
      onClearCapture() {},
    })

    // During Stage-1 ('lifting', pageHeld=true), liveNode stays in pageNode and captureRoot gets a synced snapshot.
    const holdState = createSurfaceHoldState()
    reparentLiveDom(liveNode, pageNode, captureRoot, true, { page: true, gl: true }, true, holdState, null)
    expect(liveNode.parentElement).toBe(pageNode)
    expect(document.activeElement).toBe(input)
    expect(pageNode.querySelector('[inert]')).toBeNull()
    expect(holdState.captureSnapshot).not.toBeNull()
    const snapInput = captureRoot.querySelector<HTMLInputElement>('input')!
    const snapBtn = captureRoot.querySelector<HTMLButtonElement>('button')!
    expect(snapInput.value).toBe('hello')
    expect(snapBtn.hasAttribute(HOVER_ATTR)).toBe(true)
    expect(snapBtn.hasAttribute(ACTIVE_ATTR)).toBe(true)

    // Typing on pageNode during lifting syncs into the capture snapshot.
    input.value = 'world'
    input.setSelectionRange(1, 4)
    syncLiftingSnapshot(liveNode, captureRoot, holdState, null)
    expect(captureRoot.querySelector<HTMLInputElement>('input')?.value).toBe('world')

    // Stage-2 (pageHeld=false) moves liveNode into captureRoot even without moveBefore, keeping focus & selection.
    const moveDesc = Object.getOwnPropertyDescriptor(Element.prototype, 'moveBefore')
    Reflect.deleteProperty(Element.prototype, 'moveBefore')
    try {
      reparentLiveDom(liveNode, pageNode, captureRoot, true, { page: true, gl: true }, false, holdState, null)
      expect(calls).toEqual(['enterCapture'])
      expect(liveNode.parentElement).toBe(captureRoot)
      expect(holdState.captureSnapshot).toBeNull()
      expect(document.activeElement).toBe(input)
      expect(input.selectionStart).toBe(1)
      expect(input.selectionEnd).toBe(4)

      reparentLiveDom(liveNode, pageNode, captureRoot, true, { page: true, gl: false }, true, holdState, null)
      expect(calls).toEqual(['enterCapture', 'leaveCapture'])
      expect(liveNode.parentElement).toBe(pageNode)
      expect(document.activeElement).toBe(input)
    } finally {
      if (moveDesc) Object.defineProperty(Element.prototype, 'moveBefore', moveDesc)
    }
  })

  it('does not keep presenting a video after its stream changes without a URL change', () => {
    const root = document.createElement('div')
    const video = document.createElement('video')
    root.append(video)
    const originalStream = {}
    Object.defineProperty(video, 'srcObject', { value: originalStream, configurable: true })
    const presented = [{ video, source: video.currentSrc, provider: video.srcObject }]
    expect(presentedVideosRefusal(root, presented)).toBeNull()

    const replacementStream = {}
    Object.defineProperty(video, 'srcObject', { value: replacementStream, configurable: true })
    expect(video.currentSrc).toBe('')
    expect(presentedVideosRefusal(root, presented)).toBe('preparing')
  })

  it('does not keep presenting a video after a media key session attaches', () => {
    const root = document.createElement('div')
    const video = document.createElement('video')
    root.append(video)
    const presented = [{ video, source: video.currentSrc, provider: video.srcObject }]
    expect(presentedVideosRefusal(root, presented)).toBeNull()

    Object.defineProperty(video, 'mediaKeys', { value: {} })
    expect(presentedVideosRefusal(root, presented)).toBe('video-encrypted')
  })

  it('ignores foreign held-button presses in syncHover, keeps canvas pass-through, and clears seeded hover off-surface', () => {
    const host = getOrCreateGpuHost('gpu-pointer-gate-foreign-test')
    const internal = hostInternals.get(host)!
    const canvas = document.createElement('canvas')
    canvas.getBoundingClientRect = () => new DOMRect(0, 0, 400, 300)
    document.body.append(canvas)

    const liveNode = document.createElement('div')
    const btn = document.createElement('button')
    liveNode.append(btn)
    document.body.append(liveNode)
    liveNode.getBoundingClientRect = () => new DOMRect(100, 100, 100, 100)
    btn.getBoundingClientRect = () => new DOMRect(110, 110, 80, 80)

    btn.setAttribute('data-sim-hover', '')
    const origQueryAll = liveNode.querySelectorAll.bind(liveNode)
    vi.spyOn(liveNode, 'querySelectorAll').mockImplementation((sel: string) =>
      sel === ':hover' ? origQueryAll('[data-sim-hover]') : origQueryAll(sel),
    )
    seedHoverFromPage(liveNode)
    expect(btn.hasAttribute(HOVER_ATTR)).toBe(true)

    const gate = installPointerGate(host, canvas, 'surfaces')
    const origElFromPoint = document.elementFromPoint
    document.elementFromPoint = () => canvas

    const unreg = host.registerSurface(makeTestSurface({ element: () => liveNode }))

    try {
      const down = new Event('pointerdown', { bubbles: true })
      Object.defineProperties(down, {
        isTrusted: { value: true },
        pointerId: { value: 1 },
        pointerType: { value: 'mouse' },
        isPrimary: { value: true },
        button: { value: 0 },
        buttons: { value: 1 },
        pressure: { value: 0.5 },
        clientX: { value: 10 },
        clientY: { value: 10 },
      })
      document.dispatchEvent(down)

      gate.syncHover()
      expect(canvas.style.pointerEvents).toBe('none')
      expect(btn.hasAttribute(HOVER_ATTR)).toBe(false)
      expect(internal.surfaces.size).toBe(1)
    } finally {
      unreg()
      gate.dispose()
      clearPointerState(liveNode)
      document.elementFromPoint = origElFromPoint
    }
  })

  it('rides the native rig for planar pointerRoute="auto" surfaces and falls back to relay when deformed', () => {
    const engine: CaptureEngine = {
      name: 'snapdom',
      native: true,
      honorsSurfaceLive: true,
      available: () => true,
      refusal: 'unused',
      createSource: () => {
        throw new Error('unused')
      },
    }
    setCaptureEngine(engine)

    const host = getOrCreateGpuHost('gpu-native-route-test')
    host.viewport.width = 800
    host.viewport.height = 600
    host.viewport.proj.set([1 / 400, 0, 0, 0, 0, 1 / 300, 0, 0, 0, 0, -1, 0, 0, 0, 0, 1])
    host.viewport.view.set([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1])

    const canvas = document.createElement('canvas')
    canvas.getBoundingClientRect = () => new DOMRect(0, 0, 800, 600)
    const sourceHost = document.createElement('div')
    const rootEl = document.createElement('div')
    sourceHost.append(rootEl)
    document.body.append(canvas, sourceHost)

    let isDeformed = false
    const gate = installPointerGate(host, canvas, 'surfaces')
    const unreg = host.registerSurface(
      makeTestSurface({
        element: () => rootEl,
        sourceHost: () => sourceHost,
        pointerRoute: () => 'auto',
        deformed: () => isDeformed,
      }),
    )

    try {
      gate.syncHover()
      expect(sourceHost.style.transform).toContain('matrix3d(')
      expect(rootEl.style.visibility).toBe('visible')

      // Vertex deformation falls back cleanly to relay and parks the native rig.
      isDeformed = true
      gate.syncHover()
      expect(sourceHost.style.transform).toBe('')
      expect(rootEl.style.visibility).toBe('')
    } finally {
      unreg()
      gate.dispose()
    }
  })
})
