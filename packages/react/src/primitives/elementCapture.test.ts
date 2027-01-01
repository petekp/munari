// @vitest-environment happy-dom
// Capture attachment follows the DOM node's lifetime without taking the original node.
import { act, Component, createElement, StrictMode, useLayoutEffect, type ReactNode } from 'react'
import { context as threeRootContext, type RootStore } from '@react-three/fiber'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { afterEach, expect, it, vi } from 'vitest'
import { createRasterizedSource, setCaptureEngine } from '@munari/core'
import { CaptureContent, useElementCapture, type ElementCapture } from './elementCapture'
import { connectCapture, createCapture, inspectCapture, setCaptureCopyBehind, setCaptureUnavailable, subscribeCaptureFrames, type CaptureStatus } from './capture'

afterEach(() => { vi.unstubAllGlobals(); document.body.innerHTML = '' })

it('keeps a stable capture identity through late attachment, replacement, and removal', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('CanvasRenderingContext2D', undefined)
  let latest: ElementCapture | undefined
  function Fixture({ version }: { version: string | null }) {
    const capture = useElementCapture()
    useLayoutEffect(() => { latest = capture })
    return version ? createElement('article', { key: version, ref: capture.ref }, version) : null
  }
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  const render = async (version: string | null) => { await act(async () => root.render(createElement(StrictMode, null, createElement(Fixture, { version })))) }
  try {
    await render(null)
    const capture = latest!
    expect(inspectCapture(capture).status.status).toBe('waiting')
    await render('first')
    const first = container.querySelector('article')!
    expect(inspectCapture(capture).status.status).toBe('unsupported')
    expect(capture.getBounds()).not.toBeNull()
    expect(first.parentElement).toBe(container)
    await render('second')
    expect(latest).toBe(capture)
    expect(container.querySelector('article')).not.toBe(first)
    expect(document.querySelectorAll('canvas')).toHaveLength(0)
    await render(null)
    expect(capture.getBounds()).toBeNull()
    expect(inspectCapture(capture).status.status).toBe('waiting')
  } finally { await act(async () => root.unmount()) }
})

class Catch extends Component<{ children?: ReactNode; onError: (error: Error) => void }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  componentDidCatch(error: Error) { this.props.onError(error) }
  render() { return this.state.failed ? null : this.props.children }
}

it('refuses to render CaptureContent inside a react-three-fiber tree', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.spyOn(console, 'error').mockImplementation(() => {})
  let caught: Error | undefined
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  // SAFETY: only the provider's presence is read; no store member is touched before the throw.
  const store = {} as RootStore
  // createElement's overload requires CaptureContent's children as a prop.
  // eslint-disable-next-line react/no-children-prop
  const content = createElement(CaptureContent, { capture: createCapture(), size: [100, 50], children: 'x' })
  await act(async () => root.render(createElement(threeRootContext, { value: store },
    createElement(Catch, { onError: error => { caught = error } }, content))))
  expect(caught?.message).toContain('must be placed in the page tree')
  await act(async () => root.unmount())
  vi.restoreAllMocks()
})

function stubCanvasPaint() {
  const canvases = new Set<HTMLCanvasElement & { onpaint: (() => void) | null }>()
  const context = { setTransform() {}, clearRect() {}, drawImage() {}, drawElementImage() {} }
  vi.stubGlobal('CanvasRenderingContext2D', class { drawElementImage() {} })
  Object.assign(HTMLCanvasElement.prototype, {
    getContext: (id: string) => (id === '2d' ? context : null),
    requestPaint(this: HTMLCanvasElement & { onpaint: (() => void) | null }) { canvases.add(this) }, onpaint: null, layoutSubtree: false,
  })
  const paint = (handle: ElementCapture | ReturnType<typeof createCapture>) => {
    for (const canvas of canvases) canvas.onpaint?.()
    const texture = inspectCapture(handle).frame?.texture
    texture?.onUpdate?.(texture)
  }
  return (handle: ElementCapture | ReturnType<typeof createCapture>, copyBehind: boolean) => vi.waitFor(() => {
    paint(handle)
    expect(inspectCapture(handle).status).toEqual({ status: 'ready', copyBehind })
  }, { timeout: 4000, interval: 5 })
}

it('still reports a copy behind when it connects after a failed build and the page has changed again', async () => {
  const shows = stubCanvasPaint()
  const capture = createCapture()
  setCaptureUnavailable(capture, 'error', 'build failed')
  setCaptureCopyBehind(capture, true)
  const connection = connectCapture(capture, document.createElement('div'), [120, 40])
  try {
    connection.repaintCopy()
    await shows(capture, true)
    connection.repaintCopy()
    setCaptureCopyBehind(capture, false)
    await shows(capture, false)
  } finally { connection.dispose() }
})

it('starts the next element with no copy behind when the one before left with a change uncopied', async () => {
  const shows = stubCanvasPaint()
  let latest: ElementCapture | undefined
  function Fixture() {
    const capture = useElementCapture()
    useLayoutEffect(() => { latest = capture })
    return null
  }
  const column = document.createElement('div')
  const card = () => {
    const element = document.createElement('div')
    element.getBoundingClientRect = () => new DOMRect(10, 10, 120, 40)
    column.append(element)
    return element
  }
  const container = document.createElement('div')
  document.body.append(column, container)
  const root = createRoot(container)
  try {
    root.render(createElement(Fixture))
    await vi.waitFor(() => { expect(latest).toBeDefined() })
    if (!latest) throw new Error('The capture did not mount')
    const capture = latest
    capture.ref(card())
    await shows(capture, false)
    column.className = 'dark'
    await Promise.resolve()
    expect(inspectCapture(capture).status.copyBehind).toBe(true)
    flushSync(() => { capture.ref(card()) })
    const reported: CaptureStatus[] = []
    const stop = subscribeCaptureFrames(capture, () => { reported.push(inspectCapture(capture).status) })
    await shows(capture, false)
    stop()
    expect(reported.filter((status) => status.copyBehind)).toEqual([])
  } finally { root.unmount() }
})

it('captures a dragged element again without the gap, and nothing for its own change or a drag beside it', async () => {
  stubCanvasPaint()
  let now = 0
  let captures = 0
  vi.spyOn(performance, 'now').mockImplementation(() => now)
  setCaptureEngine({
    name: 'snapdom', native: false, honorsSurfaceLive: false, available: () => true, refusal: '',
    createSource: (content, width, height, options) => createRasterizedSource(
      () => { captures++; return Promise.resolve(document.createElement('canvas')) }, 'snapdom', content, width, height, options,
      { now: () => now, wait: () => () => {}, afterFrame: (run) => { queueMicrotask(run); return () => {} } },
    ),
  })
  let latest: ElementCapture | undefined
  function Fixture() {
    const capture = useElementCapture()
    useLayoutEffect(() => { latest = capture })
    return null
  }
  const [card, beside, container] = [document.createElement('div'), document.createElement('div'), document.createElement('div')]
  card.getBoundingClientRect = () => new DOMRect(10, 10, 120, 40)
  document.body.append(card, beside, container)
  const root = createRoot(container)
  const send = (target: EventTarget, type: string, buttons: number) => { target.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 7, buttons })) }
  const shows = (count: number) => vi.waitFor(() => { expect(captures).toBe(count) }, { timeout: 4000, interval: 5 })
  const frames = async () => { for (let i = 0; i < 10; i++) await new Promise((resolve) => { requestAnimationFrame(resolve) }) }
  try {
    root.render(createElement(Fixture))
    await vi.waitFor(() => { expect(latest).toBeDefined() })
    latest?.ref(card)
    await shows(1)
    now += 1000
    send(card, 'pointerdown', 1)
    await shows(2)
    send(document, 'pointermove', 1)
    card.setAttribute('class', 'step-1')
    await shows(3)
    send(document, 'pointermove', 1)
    card.setAttribute('aria-valuenow', '1')
    await frames()
    expect(captures).toBe(3)
    send(document, 'pointerup', 0)

    now += 1000
    card.setAttribute('class', 'step-2')
    await frames()
    send(beside, 'pointerdown', 1)
    send(document, 'pointermove', 1)
    card.setAttribute('class', 'step-3')
    await frames()
    expect(captures).toBe(3)
  } finally {
    root.unmount()
    setCaptureEngine(null)
    vi.restoreAllMocks()
  }
})
