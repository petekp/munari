// @vitest-environment happy-dom

import { describe, expect, it } from 'vitest'
import { withoutRestoredWrites } from '@munari/core'

function batchOf(root: Element, write: () => void): MutationRecord[] {
  const observer = new MutationObserver(() => {})
  observer.observe(root, { subtree: true, attributes: true, attributeOldValue: true, childList: true })
  write()
  const records = observer.takeRecords()
  observer.disconnect()
  return records
}

describe('withoutRestoredWrites', () => {
  it("drops a React commit that writes an input's name and type back to the values they had", () => {
    const form = document.createElement('form')
    const input = Object.assign(document.createElement('input'), { type: 'email' })
    form.append(input)
    const records = batchOf(form, () => {
      input.name = ''
      input.type = 'email'
      input.removeAttribute('name')
    })
    expect(records).toHaveLength(3)
    expect(withoutRestoredWrites(records)).toEqual([])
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
    expect(kept.map((record) => record.attributeName ?? record.type).sort()).toEqual(['childList', 'class', 'data-gone'])
    expect(kept.find((record) => record.attributeName === 'class')?.oldValue).toBeNull()
  })
})
