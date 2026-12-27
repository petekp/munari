// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRasterizedSource, type DomTextureSource, type ElementRasterizer, type ElementSelection, type RasterImage } from '@munari/core'
import { HARNESSES, PAST_THE_GAP_MS, handCranked, installRasterContext } from './captureEngineHarnesses'

const QUICK_CAPTURE_MS = 10
const SLOW_CAPTURE_MS = 400
const EDIT_WAIT_MS = 200
const LETTER_WIDTH = 10

it('keeps a visible native host painting while the first selection is being prepared', async () => {
  const make = HARNESSES.find(([name]) => name === 'html-in-canvas')?.[1]
  if (!make) throw new Error('Missing native paint harness')
  const harness = make()
  harness.install()
  const field = document.createElement('input')
  field.value = 'keep this draft'
  document.body.append(field)
  const source = harness.engine.createSource('<div></div>', 200, 60)
  try {
    await harness.deliver(source)
    const previous = source.currentPaint()
    if (!previous) throw new Error('Missing initial page copy')
    field.focus()
    field.setSelectionRange(5, 9, 'backward')
    const pending = source.prepareHostPaint?.(field)
    expect(pending).toBeInstanceOf(Promise)
    source.element.append(field)
    field.focus()
    field.setSelectionRange(5, 9, 'backward')
    source.setHostPainted(true)
    source.repaint()
    const next = source.nextRead()
    await harness.deliver(source)
    expect(source.currentPaint()?.read).toBe(next)
    await pending
    expect(source.prepareHostPaint?.(field)).toBeNull()
  } finally {
    source.dispose()
    field.remove()
    harness.uninstall()
  }
})

describe('the selection on a rasterized source', () => {
  let time: ReturnType<typeof handCranked>
  let captured: (ElementSelection | null)[]
  let captureMs: number
  let sources: DomTextureSource[]
  let restoreContext: () => void

  const flush = async () => {
    await vi.dynamicImportSettled()
    for (let i = 0; i < 12; i++) await Promise.resolve()
  }
  const pass = async (ms: number) => {
    for (let passed = 0; passed < ms; passed += 10) {
      time.pass(10)
      await flush()
    }
  }
  const settle = async () => {
    await flush()
    await pass(3 * PAST_THE_GAP_MS)
  }
  const textOf = (selector: string) => {
    const node = document.querySelector(selector)?.firstChild
    if (!node) throw new Error(`No text in ${selector}`)
    return node
  }
  const select = (selector: string, start: number, end: number) => {
    document.getSelection()?.setBaseAndExtent(textOf(selector), start, textOf(selector), end)
    document.dispatchEvent(new Event('selectionchange'))
  }
  const clear = () => {
    document.getSelection()?.removeAllRanges()
    document.dispatchEvent(new Event('selectionchange'))
  }
  const capture: ElementRasterizer = (_element, _scaleX, _scaleY, { selection = null } = {}) => {
    captured.push(selection)
    const image = document.createElement('canvas')
    return captureMs === 0 ? Promise.resolve(image) : new Promise<RasterImage>((resolve) => { time.clock.wait(() => { resolve(image) }, captureMs) })
  }
  const createSource = (rasterize: ElementRasterizer) => {
    const source = createRasterizedSource(rasterize, 'snapdom', '<div><p id="inside">hello there</p><input value="hello there"></div>', 200, 100, { scale: 1 }, time.clock)
    sources.push(source)
    return source
  }
  const mount = async (loadSelection: () => Promise<void> = () => Promise.resolve()) => {
    const source = createSource(Object.assign(capture.bind(null), { loadSelection }))
    document.body.append(source.host)
    await settle()
    return source
  }
  const selectedWidths = (selection: ElementSelection | null | undefined) => selection?.blocks.map(({ boxes }) => boxes[0]?.width)

  beforeEach(() => {
    time = handCranked()
    captured = []
    captureMs = 0
    sources = []
    restoreContext = installRasterContext()
    document.body.innerHTML = '<p id="outside">elsewhere</p>'
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 200, 100))
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(200)
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(100)
    vi.spyOn(Range.prototype, 'getClientRects').mockImplementation(function (this: Range) {
      const rects = [new DOMRect(this.startOffset * LETTER_WIDTH, 5, (this.endOffset - this.startOffset) * LETTER_WIDTH, 12)]
      return Object.assign(rects, { item: (index: number) => rects[index] ?? null })
    })
  })
  afterEach(() => {
    for (const source of sources) source.dispose()
    restoreContext()
    vi.useRealTimers()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    document.getSelection()?.removeAllRanges()
    document.body.replaceChildren()
  })

  it('captures the selected text, and again without it once the selection is gone', async () => {
    await mount()
    const before = captured.length
    select('#inside', 0, 5)
    await settle()
    expect(captured.slice(before).map(selectedWidths)).toEqual([[5 * LETTER_WIDTH]])
    clear()
    await settle()
    expect(captured.slice(before + 1)).toEqual([null])
  })

  it('captures again when a selection made before the source is cleared', async () => {
    const source = createSource(Object.assign(capture.bind(null), { loadSelection: () => Promise.resolve() }))
    document.body.append(source.host)
    document.getSelection()?.setBaseAndExtent(textOf('#inside'), 0, textOf('#inside'), 5)
    await settle()
    expect(selectedWidths(captured.at(-1))).toEqual([5 * LETTER_WIDTH])
    clear()
    await settle()
    expect(captured.at(-1)).toBeNull()
  })

  it('captures nothing for a selection elsewhere on the page or one that did not change', async () => {
    await mount()
    select('#inside', 0, 5)
    await settle()
    const before = captured.length
    document.dispatchEvent(new Event('selectionchange'))
    await settle()
    expect(captured.length).toBe(before)
    select('#outside', 0, 4)
    await settle()
    expect(captured.slice(before)).toEqual([null])
    select('#outside', 1, 6)
    await settle()
    expect(captured.length).toBe(before + 1)
  })

  it('captures the text selected in a field that stops the event', async () => {
    const source = await mount()
    const field = source.element.querySelector('input')
    if (!field) throw new Error('The source holds no field')
    field.addEventListener('selectionchange', (event) => { event.stopPropagation() })
    field.focus()
    field.setSelectionRange(0, 3)
    await settle()
    const before = captured.length
    field.setSelectionRange(0, 7)
    field.dispatchEvent(new Event('selectionchange', { bubbles: true }))
    await settle()
    expect(captured.slice(before).map(selectedWidths)).toEqual([[7 * LETTER_WIDTH]])
  })

  it('changes nothing on the page to read a selection that moves', async () => {
    await mount()
    select('#inside', 0, 5)
    await settle()
    const before = captured.length
    const changes: MutationRecord[] = []
    const observer = new MutationObserver((records) => { changes.push(...records) })
    observer.observe(document, { subtree: true, childList: true, characterData: true, attributes: true })
    select('#inside', 0, 7)
    await settle()
    observer.disconnect()
    expect(captured.slice(before).map(selectedWidths)).toEqual([[7 * LETTER_WIDTH]])
    expect(changes).toEqual([])
  })

  it('asks a rasterizer that draws no selection for no capture', async () => {
    const source = createSource(capture.bind(null))
    document.body.append(source.host)
    await settle()
    const before = captured.length
    select('#inside', 0, 5)
    await settle()
    expect(captured.length).toBe(before)
  })

  it('goes on capturing while the drawing code loads, and adds the selection once it has', async () => {
    const loads: (() => void)[] = []
    const source = await mount(() => new Promise((resolve) => { loads.push(resolve) }))
    const before = captured.length
    select('#inside', 0, 5)
    await settle()
    expect(captured.slice(before)).toEqual([null])
    source.repaint()
    await settle()
    expect(captured.slice(before)).toEqual([null, null])
    for (const finish of loads) finish()
    await settle()
    expect(captured.slice(before + 2).map(selectedWidths)).toEqual([[5 * LETTER_WIDTH]])
  })

  it('goes on capturing after the drawing code fails to load, and tries again on the next selection', async () => {
    const reported = vi.fn<(cause: unknown) => void>()
    vi.stubGlobal('reportError', reported)
    let isOnline = false
    const source = await mount(() => isOnline ? Promise.resolve() : Promise.reject(new Error('offline')))
    const before = captured.length
    select('#inside', 0, 5)
    await settle()
    source.repaint()
    await settle()
    expect(captured.slice(before)).toEqual([null, null])
    expect(reported).toHaveBeenCalledTimes(1)
    isOnline = true
    select('#inside', 0, 6)
    await settle()
    expect(selectedWidths(captured.at(-1))).toEqual([6 * LETTER_WIDTH])
  })

  it('adds the selection once the drawing code loads again, with no new selection', async () => {
    vi.stubGlobal('reportError', vi.fn())
    let isOnline = false
    await mount(() => isOnline ? Promise.resolve() : Promise.reject(new Error('offline')))
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] })
    select('#inside', 0, 5)
    await settle()
    expect(captured.at(-1)).toBeNull()
    isOnline = true
    vi.advanceTimersByTime(60_000)
    await settle()
    expect(selectedWidths(captured.at(-1))).toEqual([5 * LETTER_WIDTH])
  })

  it.each([
    ['nine times a second when a capture is quick', QUICK_CAPTURE_MS, 1000, 9],
    ['half the time when a capture is slow', SLOW_CAPTURE_MS, 4000, 5],
  ])('follows a drag %s, to its last position', async (_name, ms, dragMs, expected) => {
    await mount()
    select('#inside', 0, 1)
    await settle()
    captureMs = ms
    const before = captured.length
    for (let passed = 0; passed < dragMs; passed += 20) {
      select('#inside', 0, 2 + ((passed / 20) % 8))
      await pass(20)
    }
    expect(Math.abs(captured.length - before - expected)).toBeLessThanOrEqual(1)
    select('#inside', 0, 11)
    await pass(3 * ms + 3 * PAST_THE_GAP_MS)
    expect(selectedWidths(captured.at(-1))).toEqual([11 * LETTER_WIDTH])
  })

  it('does not hold an edit back for as long as a slow capture of a selection took', async () => {
    const source = await mount()
    captureMs = SLOW_CAPTURE_MS
    select('#inside', 0, 5)
    await pass(SLOW_CAPTURE_MS + 20)
    const before = captured.length
    select('#inside', 0, 6)
    source.repaint()
    await pass(EDIT_WAIT_MS)
    expect(captured.length).toBe(before + 1)
  })
})
