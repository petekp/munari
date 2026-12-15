// @vitest-environment happy-dom

import { describe, expect, it } from 'vitest'
import { controlsUnchangedSince, withoutRestoredWrites } from '@munari/core'

function batchOf(root: Element, write: () => void): MutationRecord[] {
  const observer = new MutationObserver(() => {})
  observer.observe(root, { subtree: true, attributes: true, attributeOldValue: true, childList: true })
  write()
  const records = observer.takeRecords()
  observer.disconnect()
  return records
}

describe('withoutRestoredWrites', () => {
  it("drops a React commit that writes an input's name and type back while its controls keep the state read", () => {
    const form = document.createElement('form')
    const input = Object.assign(document.createElement('input'), { type: 'email', name: 'email' })
    form.append(input)
    const unchanged = controlsUnchangedSince(form)
    const records = batchOf(form, () => {
      input.name = ''
      input.type = 'email'
      input.name = 'email'
    })
    expect(records).toHaveLength(3)
    expect(withoutRestoredWrites(records, unchanged)).toEqual([])
    expect(withoutRestoredWrites(records).map((record) => record.attributeName)).toEqual(['name', 'type', 'name'])
  })

  it('keeps the same commit when it toggled a controlled checkbox, whose checked state no attribute shows', () => {
    const form = document.createElement('form')
    const box = Object.assign(document.createElement('input'), { type: 'checkbox', name: 'agree' })
    form.append(box)
    const unchanged = controlsUnchangedSince(form)
    const records = batchOf(form, () => {
      box.name = ''
      box.type = 'checkbox'
      box.checked = true
      box.name = 'agree'
    })
    expect(withoutRestoredWrites(records, unchanged).map((record) => record.attributeName)).toEqual(['name', 'type', 'name'])
  })

  it('keeps a toggle whose writes only repeat values, of a checkbox with an empty name and of one read as the root', () => {
    const form = document.createElement('form')
    const unnamed = Object.assign(document.createElement('input'), { type: 'checkbox', name: '' })
    form.append(unnamed)
    const formUnchanged = controlsUnchangedSince(form)
    const unnamedToggle = batchOf(form, () => {
      unnamed.type = 'checkbox'
      unnamed.checked = true
    })
    expect(withoutRestoredWrites(unnamedToggle, formUnchanged).map((record) => record.attributeName)).toEqual(['type'])
    const box = Object.assign(document.createElement('input'), { type: 'checkbox', name: 'agree' })
    const boxUnchanged = controlsUnchangedSince(box)
    const boxToggle = batchOf(box, () => {
      box.name = ''
      box.checked = true
      box.name = 'agree'
    })
    expect(withoutRestoredWrites(boxToggle, boxUnchanged).map((record) => record.attributeName)).toEqual(['name', 'name'])
  })

  it('keeps a class removed and added back, an in-between value a style can see, and drops one written with the value it had', () => {
    const root = document.createElement('div')
    root.className = 'shake'
    root.setAttribute('data-same', 'x')
    const records = batchOf(root, () => {
      root.classList.remove('shake')
      root.classList.add('shake')
      root.setAttribute('data-same', 'x')
    })
    expect(withoutRestoredWrites(records, () => true).map((record) => record.attributeName)).toEqual(['class', 'class'])
  })

  it('keeps an attribute that ends the batch at another value, a removed one, and every child change', () => {
    const root = document.createElement('div')
    root.setAttribute('data-gone', 'x')
    const records = batchOf(root, () => {
      root.setAttribute('class', 'a')
      root.setAttribute('class', 'b')
      root.removeAttribute('data-gone')
      root.append(document.createElement('span'))
    })
    const kept = withoutRestoredWrites(records)
    expect(kept.map((record) => record.attributeName ?? record.type)).toEqual(['class', 'class', 'data-gone', 'childList'])
  })
})
