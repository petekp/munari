// @vitest-environment happy-dom
// WebGPU pointer gate, lifting retention & native route — verifies page-resident
// `'lifting'` snapshots, Stage-2 focus/selection preservation without moveBefore,
// foreign drag silence and lazy
// `pointerRoute="auto"` handoffs.

import { afterEach, describe, expect, it, vi } from 'vitest'
import { canvasTakesPointer, hitAreaBounds } from '../primitives/hitAreaTestReading'
import {
  ACTIVE_ATTR,
  clearPointerState,
  HOVER_ATTR,
  seedHoverFromPage,
  setCaptureEngine,
} from '@munari/core'
import { getOrCreateGpuHost, hostInternals, type RegisteredSurface } from './host'
import { installPointerGate } from './gpuPointerGate'
import { surfaceDrawOrderFor } from './gpuSurfaceHit'
import { boxAtStyleOffsets, makeTestSurface, nativeCapture, stubRenderer, stubView, trusted } from './gpuTestDoubles'
import { mat4FromPositionEulerScale, mat4Invert, mat4Multiply, mat4PerspectiveZeroToOne } from './math'
import {
  registerPointerLifecycleBridge,
  reparentLiveDom,
  syncLiftingSnapshot,
} from './surfaceDomHold'
import { createSurfaceHoldState } from './surfaceResources'
import { presentedVideosRefusal } from './surfaceVideoSnapshot'

const still = { live: false, shownReadAt: null }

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
    reparentLiveDom(liveNode, pageNode, captureRoot, true, { page: true, gl: true }, true, holdState, null, still)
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
      reparentLiveDom(liveNode, pageNode, captureRoot, true, { page: true, gl: true }, false, holdState, null, still)
      expect(calls).toEqual(['enterCapture'])
      expect(liveNode.parentElement).toBe(captureRoot)
      expect(holdState.captureSnapshot).toBeNull()
      expect(document.activeElement).toBe(input)
      expect(input.selectionStart).toBe(1)
      expect(input.selectionEnd).toBe(4)

      reparentLiveDom(liveNode, pageNode, captureRoot, true, { page: true, gl: false }, true, holdState, null, still)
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
      expect(canvasTakesPointer(canvas)).toBe(false)
      expect(btn.hasAttribute(HOVER_ATTR)).toBe(false)
      expect(internal.surfaces.size).toBe(1)
    } finally {
      unreg()
      gate.dispose()
      clearPointerState(liveNode)
      document.elementFromPoint = origElFromPoint
    }
  })

  it('relays hover to the last drawn surface, even behind another, and respects the camera range, pass-through and a press the browser gave the content', () => {
    const host = getOrCreateGpuHost('gpu-pointer-gate-stacked-planes')
    const { renderer } = stubRenderer()
    const drawOrder = surfaceDrawOrderFor(renderer)
    host.renderer = renderer
    const canvas = document.createElement('canvas')
    canvas.getBoundingClientRect = () => new DOMRect(0, 0, 400, 300)
    host.canvas = canvas
    const { viewport } = host
    const cameraZ = viewport.cameraZ
    mat4PerspectiveZeroToOne(42, 4 / 3, 1, cameraZ * 3, viewport.proj)
    mat4FromPositionEulerScale(0, 0, -cameraZ, 0, 0, 0, 1, 1, 1, viewport.view)
    mat4Multiply(viewport.proj, viewport.view, viewport.viewProj)
    mat4Invert(viewport.viewProj, viewport.invViewProj)
    document.body.append(canvas)
    vi.spyOn(document, 'elementFromPoint').mockReturnValue(canvas)

    const createSurface = (id: string, x: number) => {
      const root = document.createElement('div')
      const button = document.createElement('button')
      root.append(button)
      document.body.append(root)
      root.getBoundingClientRect = button.getBoundingClientRect = () => new DOMRect(0, 0, 100, 100)
      const world = new Float32Array(16)
      const inverse = new Float32Array(16)
      const tilt = 0.35
      const pose = (z: number, alongPlaneY = 0) => {
        mat4FromPositionEulerScale(
          x, alongPlaneY * Math.cos(tilt), z + alongPlaneY * Math.sin(tilt), tilt, 0, 0, 1, 1, 1, world,
        )
        mat4Invert(world, inverse)
      }
      pose(0)
      type PointerEvents = ReturnType<RegisteredSurface['pointerEvents']>
      let pointerEvents: PointerEvents = 'geometry'
      const unregister = host.registerSurface(makeTestSurface({
        id,
        element: () => root,
        sourceHost: () => root,
        pointerEvents: () => pointerEvents,
        worldMat: () => world,
        invWorldMat: () => inverse,
      }))
      return {
        root, button, pose, unregister,
        setPointerEvents: (value: PointerEvents) => { pointerEvents = value },
      }
    }

    HTMLSelectElement.prototype.showPicker = () => {}
    const front = createSurface('front', 16)
    const rear = createSurface('rear', -8)
    const gate = installPointerGate(host, canvas, 'surfaces')
    const prepareDraw = (...ids: string[]) => {
      const pendingOrder = drawOrder.begin()
      for (const id of ids) pendingOrder.add(id)
    }
    const draw = (...ids: string[]) => {
      prepareDraw(...ids)
      drawOrder.commit()
    }
    const hover = (target: Node = document, isTrusted = true) => {
      const move = new PointerEvent('pointermove', { clientX: 200, clientY: 150, pointerId: 1, pointerType: 'mouse', bubbles: true })
      Object.defineProperty(move, 'isTrusted', { value: isTrusted })
      target.dispatchEvent(move)
      return [front.button, rear.button].map((button) => button.hasAttribute(HOVER_ATTR))
    }
    try {
      draw('front', 'rear')
      expect(hover()).toEqual([false, true])
      draw('rear', 'front')
      expect(hover()).toEqual([true, false])
      prepareDraw('front', 'rear')
      expect(hover()).toEqual([true, false])
      rear.pose(0, 43.3)
      draw('rear', 'front')
      expect(hover()).toEqual([true, false])
      rear.pose(0.125, 43.3)
      draw('rear', 'front')
      expect(hover()).toEqual([true, false])
      front.pose(cameraZ)
      draw('rear', 'front')
      expect(hover()).toEqual([false, true])
      front.pose(0)
      rear.pose(0)
      front.setPointerEvents('content')
      front.root.style.pointerEvents = 'none'
      front.button.style.pointerEvents = 'none'
      draw('rear', 'front')
      expect(hover()).toEqual([false, true])
      front.setPointerEvents('none')
      expect(hover()).toEqual([false, true])
      front.setPointerEvents('geometry')
      front.root.style.pointerEvents = ''
      front.button.style.pointerEvents = ''
      draw('rear')
      expect(hover()).toEqual([false, true])
      vi.mocked(document.elementFromPoint).mockReturnValue(front.button)
      expect(hover()).toEqual([false, false])
      vi.mocked(document.elementFromPoint).mockReturnValue(rear.button)
      expect(hover()).toEqual([false, true])
      vi.mocked(document.elementFromPoint).mockReturnValue(canvas)
      draw('rear', 'front')
      expect(hover(document, false)).toEqual([false, true])
      expect(hover(canvas, false)).toEqual([true, false])
      const heard = vi.fn()
      front.button.addEventListener('pointerdown', heard)
      vi.mocked(document.elementFromPoint).mockReturnValue(front.button)
      const press = new PointerEvent('pointerdown', { clientX: 200, clientY: 150, pointerId: 1, pointerType: 'mouse', bubbles: true, cancelable: true })
      Object.defineProperty(press, 'isTrusted', { value: true })
      front.button.dispatchEvent(press)
      expect(heard.mock.calls).toEqual([[press]])
      expect(press.defaultPrevented).toBe(false)
      gate.syncHover()
      expect(front.button.hasAttribute(HOVER_ATTR)).toBe(true)
    } finally {
      Reflect.deleteProperty(HTMLSelectElement.prototype, 'showPicker')
      front.unregister()
      rear.unregister()
      gate.dispose()
      host.canvas = null
      host.renderer = null
    }
  })

  it('takes the pointer only where the card is drawn while a mouse rests on it, and everywhere while the mouse holds it', () => {
    const { host, canvas } = stubView('gpu-pointer-gate-outline')
    const { viewport } = host
    mat4Multiply(viewport.proj, viewport.view, viewport.viewProj)
    mat4Invert(viewport.viewProj, viewport.invViewProj)
    document.body.append(canvas)
    vi.spyOn(document, 'elementFromPoint').mockReturnValue(canvas)
    const root = document.createElement('div')
    root.getBoundingClientRect = () => new DOMRect(0, 0, 100, 100)
    document.body.append(root)
    const world = new Float32Array(16)
    const inverse = new Float32Array(16)
    const place = (x: number) => mat4Invert(mat4FromPositionEulerScale(x, 0, 0, 0, 0, 0, 1, 1, 1, world), inverse)
    place(0)
    const unregister = host.registerSurface(makeTestSurface({ element: () => root, sourceHost: () => root, worldMat: () => world, invWorldMat: () => inverse }))
    const gate = installPointerGate(host, canvas, 'surfaces')
    const point = { bubbles: true, clientX: 400, clientY: 300, pointerId: 1, pointerType: 'mouse' }
    try {
      document.body.dispatchEvent(trusted(new PointerEvent('pointermove', point)))
      expect(hitAreaBounds(canvas)).toEqual([350, 250, 450, 350])
      place(30)
      gate.syncHover()
      expect(hitAreaBounds(canvas)).toEqual([380, 250, 480, 350])
      document.body.dispatchEvent(trusted(new PointerEvent('pointerout', { ...point, relatedTarget: null })))
      gate.syncHover()
      expect(canvasTakesPointer(canvas)).toBe(false)
      document.body.dispatchEvent(trusted(new PointerEvent('pointerdown', { ...point, buttons: 1 })))
      expect(hitAreaBounds(canvas)).toBe('whole')
    } finally {
      unregister()
      gate.dispose()
      host.canvas = null
    }
  })

  it('rides the native rig for planar pointerRoute="auto" surfaces and falls back to relay when deformed', () => {
    setCaptureEngine(nativeCapture)
    const layout = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(boxAtStyleOffsets)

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
      layout.mockRestore()
    }
  })
})
