// @vitest-environment happy-dom — happy-dom is a root devDependency (package.json)

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ForwardPointerSample } from '@munari/core'
import { ROOT, box, installForwardFixture, pointerSample, realPointer, root, trusted } from './forwardFixture'

installForwardFixture()

const CHARACTER_PX = 10
const TEXT_BOX = [20, 200, 300, 220] as const
const TEXT = 'plain text goes here'

let words: HTMLElement
let forward: typeof import('@munari/core').forwardPointer
let stopTracking: () => void

const press = (kind: 'move' | 'down' | 'up', character: number, sample: Partial<ForwardPointerSample> = {}) => {
  const [left, top] = TEXT_BOX
  const x = left + (character + 0.2) * CHARACTER_PX
  return forward(root, x / ROOT.right, 1 - (top + 10) / ROOT.bottom, kind, pointerSample(sample))
}
const loaded = () => vi.dynamicImportSettled()
const caret = () => {
  const selection = document.getSelection()
  return selection?.rangeCount ? [selection.anchorOffset, selection.focusOffset] : null
}

beforeEach(async () => {
  vi.resetModules()
  const core = await import('@munari/core')
  forward = core.forwardPointer
  stopTracking = core.trackPointerPlace()
  words = document.createElement('p')
  words.textContent = TEXT
  root.append(words)
  box(words, ...TEXT_BOX)
  document.getSelection()?.removeAllRanges()

  const [left, top] = TEXT_BOX
  const rectOf = (range: Range) => new DOMRect(left + range.startOffset * CHARACTER_PX, top, (range.endOffset - range.startOffset) * CHARACTER_PX, 20)
  vi.spyOn(Range.prototype, 'getBoundingClientRect').mockImplementation(function (this: Range) { return rectOf(this) })
  vi.spyOn(Range.prototype, 'getClientRects').mockImplementation(function (this: Range) {
    const rects = this.startContainer === words.firstChild || this.startContainer === words ? [rectOf(this)] : []
    return Object.assign(rects, { item: (index: number) => rects[index] ?? null })
  })
})

afterEach(() => {
  stopTracking()
  vi.restoreAllMocks()
})

describe('a press that comes before the text code has loaded', () => {
  it('places its caret once the code is there', async () => {
    press('down', 3)
    press('up', 3)
    expect(caret()).toBeNull()

    await loaded()

    expect(caret()).toEqual([3, 3])
  })

  it('places nothing after a later key', async () => {
    press('down', 3)
    press('up', 3)
    window.dispatchEvent(trusted(new KeyboardEvent('keydown', { key: 'a' })))

    await loaded()

    expect(caret()).toBeNull()
  })
})

describe('a press on text', () => {
  beforeEach(async () => {
    press('move', 0)
    await loaded()
  })

  it('selects through its drag and stops at its release', () => {
    press('down', 3)
    press('move', 8)
    press('up', 8)
    press('move', 12)

    expect(caret()).toEqual([3, 8])
  })

  it('goes on with its drag after the app shortens the text', () => {
    press('down', 18)
    if (words.firstChild) words.firstChild.nodeValue = 'plain'
    press('move', 3)

    expect(caret()?.[1]).toBe(3)
  })

  it.each(['mouse', 'touch'])('still clicks, reports the error and leaves nothing on the page when a %s press cannot be placed', async (pointerType) => {
    const reported = vi.fn()
    const clicked = vi.fn()
    vi.stubGlobal('reportError', reported)
    words.addEventListener('click', clicked)
    const before = document.documentElement.childElementCount
    vi.spyOn(Range.prototype, 'getClientRects').mockImplementation(() => { throw new Error('no layout') })

    press('down', 3, { pointerType })
    press('up', 3, { pointerType })

    expect(reported).toHaveBeenCalledOnce()
    expect(clicked).toHaveBeenCalledOnce()
    expect(document.documentElement.childElementCount).toBe(before)
    await vi.waitFor(() => expect(words.closest('[data-active]')).toBeNull())
    vi.unstubAllGlobals()
  })

  it('ignores another pointer that moves during its drag', () => {
    press('down', 3)
    press('move', 8)
    press('move', 12, { pointerId: 2, pointerType: 'touch', isPrimary: false })

    expect(caret()).toEqual([3, 8])
  })

  it('takes the word on a second press in the same place, and not on one elsewhere', () => {
    realPointer('pointerdown', { at: 0 })
    press('down', 7)
    press('up', 7)
    realPointer('pointerdown', { at: 200 })
    press('down', 7)
    press('up', 7)
    expect(String(document.getSelection())).toBe('text')

    realPointer('pointerdown', { at: 300, x: 50 })
    press('down', 12)
    expect(caret()).toEqual([12, 12])
  })

  it.each(['mousedown', 'pointerdown', 'selectstart'])('leaves the selection alone when %s is prevented', (type) => {
    words.addEventListener(type, (event) => event.preventDefault())

    press('down', 3)
    press('move', 8)

    expect(caret()).toBeNull()
  })

  it('selects nothing for a second mouse button', () => {
    press('down', 3, { button: 2 })

    expect(caret()).toBeNull()
  })
})
