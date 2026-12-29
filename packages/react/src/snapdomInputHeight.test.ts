// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi } from 'vitest'
import type { CaptureContext } from '@zumer/snapdom'
import { autoInputHeightPlugin } from './snapdomInputHeight'

function pageInput(name: string, height: string): HTMLInputElement {
  const input = document.createElement('input')
  input.name = name
  Object.defineProperty(input, 'computedStyleMap', { value: () => new Map([['height', height]]) })
  document.body.append(input)
  return input
}

function capture(copies: ReadonlyArray<readonly [tag: string, source: HTMLInputElement | null]>) {
  const clone = document.createElement('div')
  const nodeMap = new Map<Node, Node>()
  const drawn = copies.map(([tag, source]) => {
    const copy = document.createElement(tag)
    copy.style.height = '24px'
    clone.append(copy)
    if (source) nodeMap.set(copy, source)
    return copy
  })
  const context: CaptureContext = {
    element: document.body, clone, nodeMap, exclude: [], excludePredicates: null,
    filter: null, format: 'svg', type: 'svg', needs: 'render',
    shouldExclude: () => false,
    get options() { return context },
  }
  const announce = vi.fn()
  void autoInputHeightPlugin(announce).afterClone?.(context)
  return { heights: drawn.map((copy) => copy.style.height), warnings: announce.mock.calls.map(([code]) => code) }
}

afterEach(() => document.body.replaceChildren())

describe('autoInputHeightPlugin', () => {
  it('restores the height of a field captured on its own, without a warning', () => {
    pageInput('before', '40px')
    const field = pageInput('field', 'auto')
    pageInput('after', '40px')
    expect(capture([['input', field]])).toEqual({ heights: ['auto'], warnings: [] })
  })

  it('keeps the size of a drawing that stands in for an input', () => {
    const drawn = pageInput('drawn', 'auto')
    const field = pageInput('field', 'auto')
    const sized = pageInput('sized', '24px')
    expect(capture([['div', drawn], ['input', field], ['input', sized]]))
      .toEqual({ heights: ['24px', 'auto', '24px'], warnings: [] })
  })

  it('warns about a captured input that matches none on the page', () => {
    const field = pageInput('field', 'auto')
    expect(capture([['input', null], ['input', field]]))
      .toEqual({ heights: ['24px', 'auto'], warnings: ['munari-input-height-unpaired'] })
  })
})
