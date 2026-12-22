// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRasterizedSource, type DomTextureSource } from '@munari/core'
import { PAST_THE_GAP_MS, handCranked, installRasterContext } from './captureEngineHarnesses'

const HALF_BLINK_MS = 500

describe('the caret on a rasterized source', () => {
  let time: ReturnType<typeof handCranked>
  let captures: number
  let fills: number[][]
  let caretX: number
  let source: DomTextureSource
  let restoreContext: () => void

  const flush = async () => {
    await vi.dynamicImportSettled()
    for (let i = 0; i < 8; i++) await Promise.resolve()
  }
  const settle = async () => {
    for (let round = 0; round < 2; round++) {
      await flush()
      time.pass(PAST_THE_GAP_MS)
      await flush()
    }
  }
  const text = () => {
    const node = source.element.querySelector<HTMLElement>('[contenteditable]')
    if (!node) throw new Error('The source holds no editable text')
    return node
  }
  const select = (start: number, end: number) => {
    const node = text().firstChild
    if (!node) throw new Error('The editable text is empty')
    document.getSelection()?.setBaseAndExtent(node, start, node, end)
    text().dispatchEvent(new Event('selectionchange', { bubbles: true }))
  }
  const layOut = () => {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 200, 100))
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(200)
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(100)
  }
  const focusText = async () => {
    text().focus()
    select(1, 1)
    await settle()
  }
  const retouches = () => {
    if (!source.retouches) throw new Error('A rasterized source reports its retouches')
    return source.retouches
  }

  beforeEach(async () => {
    time = handCranked()
    captures = 0
    fills = []
    caretX = 10
    restoreContext = installRasterContext(undefined, (...box: unknown[]) => { fills.push(box.map(Number)) })
    vi.spyOn(document, 'hasFocus').mockReturnValue(true)
    vi.spyOn(HTMLElement.prototype, 'isContentEditable', 'get').mockImplementation(function (this: HTMLElement) {
      return this.closest('[contenteditable]') !== null
    })
    vi.spyOn(Range.prototype, 'getClientRects').mockImplementation(() => {
      const rects = [new DOMRect(caretX, 5, 0, 12)]
      return Object.assign(rects, { item: (index: number) => rects[index] ?? null })
    })
    const rasterize = () => {
      captures++
      return Promise.resolve(document.createElement('canvas'))
    }
    source = createRasterizedSource(rasterize, 'snapdom', '<div><p contenteditable tabindex="0">hello</p><input type="text"><input type="password"><button>Send</button></div>', 200, 100, { scale: 1 }, time.clock)
    await settle()
  })
  afterEach(() => {
    source.dispose()
    restoreContext()
    vi.restoreAllMocks()
    document.body.replaceChildren()
  })

  it('moves and blinks on the finished capture, with no new capture and no new paint', async () => {
    await focusText()
    expect(fills.at(-1)).toEqual([10, 5, 1, 12])
    const [asked, paints] = [captures, source.paintCount()]
    retouches().shown()
    caretX = 18
    select(2, 2)
    await flush()
    expect(fills.at(-1)).toEqual([18, 5, 1, 12])
    const drawn = fills.length
    const count = retouches().count()
    retouches().shown()
    time.pass(HALF_BLINK_MS)
    expect([fills.length, retouches().count()]).toEqual([drawn, count + 1])
    retouches().shown()
    time.pass(HALF_BLINK_MS)
    expect([fills.length, retouches().count()]).toEqual([drawn + 1, count + 2])
    expect([captures, source.paintCount()]).toEqual([asked, paints])
  })

  it('times the next blink only once the last one has been drawn', async () => {
    await focusText()
    retouches().shown()
    time.pass(HALF_BLINK_MS)
    expect(time.armed()).toBe(0)
    retouches().shown()
    expect(time.armed()).toBe(1)
    source.dispose()
    expect(time.armed()).toBe(0)
  })

  it.each([
    ['text', 'hunter22'],
    ['password', 'x'.repeat(8)],
  ])('measures a %s field where nothing on the page can read its text', async (type, expected) => {
    layOut()
    const measured = new Set<string | null>()
    vi.mocked(Range.prototype.getClientRects).mockImplementation(function (this: Range) {
      measured.add(this.startContainer.textContent)
      const rects = [new DOMRect(caretX, 5, 0, 12)]
      return Object.assign(rects, { item: (index: number) => rects[index] ?? null })
    })
    const field = source.element.querySelector<HTMLInputElement>(`input[type=${type}]`)
    if (!field) throw new Error(`The source holds no ${type} field`)
    field.value = 'hunter22'
    const seen: string[] = []
    const observer = new MutationObserver((records) => {
      for (const { target, addedNodes } of records) for (const node of [target, ...addedNodes]) {
        seen.push(node.textContent ?? '')
        if (node instanceof Element) seen.push(node.outerHTML, node.shadowRoot?.textContent ?? '')
      }
    })
    observer.observe(document, { subtree: true, childList: true, characterData: true, attributes: true })
    field.focus()
    field.setSelectionRange(3, 3)
    await settle()
    observer.disconnect()
    expect([[...measured], fills.length > 0]).toEqual([[expected], true])
    expect(seen.length).toBeGreaterThan(0)
    expect(seen.join('\n')).not.toMatch(/hunter22|x{8}/)
  })

  it('changes nothing on the page for a blink, and leaves nothing there once focus is gone', async () => {
    layOut()
    const field = source.element.querySelector<HTMLInputElement>('input[type=text]')
    if (!field) throw new Error('The source holds no text field')
    const before = document.documentElement.childElementCount
    field.focus()
    await settle()
    retouches().shown()
    const changes: MutationRecord[] = []
    const observer = new MutationObserver((records) => { changes.push(...records) })
    observer.observe(document, { subtree: true, childList: true, characterData: true, attributes: true })
    const count = retouches().count()
    for (let blink = 0; blink < 4; blink++) {
      time.pass(HALF_BLINK_MS)
      retouches().shown()
    }
    await flush()
    observer.disconnect()
    expect(retouches().count()).toBe(count + 4)
    expect(changes).toEqual([])
    field.blur()
    await settle()
    expect(document.documentElement.childElementCount).toBe(before)
  })

  it('runs no timer and draws nothing while no text has focus', async () => {
    source.element.querySelector('button')?.focus()
    retouches().shown()
    await settle()
    expect([fills, time.armed()]).toEqual([[], 0])
  })

  it.each<[string, () => void]>([
    ['a selected range', () => { select(1, 4) }],
    ['a transparent caret-color', () => { text().style.caretColor = 'transparent'; select(2, 2) }],
    ['a window without focus', () => { vi.mocked(document.hasFocus).mockReturnValue(false); window.dispatchEvent(new Event('blur')) }],
  ])('takes the caret off for %s', async (_name, hide) => {
    await focusText()
    retouches().shown()
    fills.length = 0
    const count = retouches().count()
    hide()
    await flush()
    expect(retouches().count()).toBe(count + 1)
    await settle()
    retouches().shown()
    time.pass(2 * HALF_BLINK_MS)
    expect([fills, time.armed()]).toEqual([[], 0])
  })

  it('stays beside the pictured text until the capture of a typed letter lands', async () => {
    await focusText()
    retouches().shown()
    fills.length = 0
    caretX = 30
    text().dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText' }))
    select(3, 3)
    for (let i = 0; i < 3; i++) await Promise.resolve()
    expect(fills.filter(([x]) => x === 30)).toEqual([])
    await settle()
    expect(fills.at(-1)).toEqual([30, 5, 1, 12])
  })

  it('captures text a script set, which fires no input event', async () => {
    await focusText()
    const asked = captures
    text().textContent = 'hi'
    await settle()
    expect(captures).toBe(asked)
    select(0, 0)
    await settle()
    expect(captures).toBe(asked + 1)
  })

  it('keeps following the caret, with no capture, after input elsewhere on the page', async () => {
    await focusText()
    const asked = captures
    document.body.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText' }))
    caretX = 18
    select(2, 2)
    await settle()
    expect(fills.at(-1)).toEqual([18, 5, 1, 12])
    expect(captures).toBe(asked)
  })

  it('follows the store through a re-cut', async () => {
    await focusText()
    source.setRasterScale(2, 2)
    expect(fills.at(-1)).toEqual([20, 10, 2, 24])
  })
})
