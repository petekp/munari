// @vitest-environment happy-dom

import { afterEach, describe, expect, it } from 'vitest'
import { HELD_PAGE_ATTRIBUTE, isPageHoldWrite, pageHoldWriting, setPageBoxHeld, setPageHeld, withPageHoldsLifted } from '@munari/core'

const owner = {}

const placed = () => {
  const element = document.createElement('div')
  document.body.append(element)
  return element
}

const recorder = (element: HTMLElement) => {
  const records: MutationRecord[] = []
  const observer = new MutationObserver(found => records.push(...found))
  observer.observe(element, { attributes: true, subtree: true })
  return {
    take() {
      records.push(...observer.takeRecords())
      return records.splice(0)
    },
    stop: () => observer.disconnect(),
  }
}

afterEach(() => {
  document.body.replaceChildren()
})

describe('page hold', () => {
  it('hides the element and puts back the author\'s visibility, display, opacity, inert and aria-hidden exactly at release', () => {
    const element = placed()
    element.style.setProperty('visibility', 'visible', 'important')
    element.style.setProperty('display', 'grid')
    element.style.setProperty('opacity', '0.5')
    element.setAttribute('aria-hidden', 'false')
    element.style.setProperty('color', 'red')
    const before = element.getAttribute('style')

    setPageHeld(element, owner, true)
    expect(element.style.visibility).toBe('hidden')
    expect(element.style.getPropertyPriority('visibility')).toBe('important')
    expect(element.style.display).toBe('grid')
    expect(element.style.opacity).toBe('0')
    expect(element.style.getPropertyPriority('opacity')).toBe('important')
    expect(element.inert).toBe(true)
    expect(element.getAttribute('aria-hidden')).toBe('true')
    expect(element.getAttribute(HELD_PAGE_ATTRIBUTE)).toBe('paint')

    setPageHeld(element, owner, false)
    expect(element.style.getPropertyValue('visibility')).toBe('visible')
    expect(element.style.getPropertyPriority('visibility')).toBe('important')
    expect(element.style.display).toBe('grid')
    expect(element.style.color).toBe('red')
    expect(element.style.opacity).toBe('0.5')
    expect(element.inert).toBe(false)
    expect(element.getAttribute('aria-hidden')).toBe('false')
    expect(element.hasAttribute(HELD_PAGE_ATTRIBUTE)).toBe(false)
    expect(new Set(element.getAttribute('style')?.split(';').map(part => part.trim()))).toEqual(new Set(before?.split(';').map(part => part.trim())))
  })

  it('keeps the element held until every owner releases it, and ignores a release by an owner that never held it', () => {
    const element = placed()
    const other = {}
    setPageHeld(element, owner, true)
    setPageHeld(element, other, true, true)
    expect(element.style.display).toBe('none')
    setPageHeld(element, {}, false)
    setPageHeld(element, other, false)
    expect(element.style.visibility).toBe('hidden')
    expect(element.style.display).toBe('')
    expect(element.getAttribute(HELD_PAGE_ATTRIBUTE)).toBe('paint')
    setPageHeld(element, owner, false)
    expect(element.style.visibility).toBe('')
    expect(element.inert).toBe(false)
  })

  it('leaves an element it never held unchanged at release', () => {
    const element = placed()
    element.style.visibility = 'hidden'
    element.inert = true
    element.setAttribute('aria-hidden', 'true')
    setPageHeld(element, owner, false)
    expect(element.style.visibility).toBe('hidden')
    expect(element.inert).toBe(true)
    expect(element.getAttribute('aria-hidden')).toBe('true')
  })

  it('keeps a value something else wrote during the hold', () => {
    const element = placed()
    setPageHeld(element, owner, true)
    element.style.visibility = 'collapse'
    element.setAttribute('aria-hidden', 'false')
    setPageHeld(element, owner, false)
    expect(element.style.visibility).toBe('collapse')
    expect(element.getAttribute('aria-hidden')).toBe('false')
    expect(element.inert).toBe(false)
  })

  it('keeps a write made during the hold that repeats the hold\'s own value', async () => {
    const element = placed()
    setPageHeld(element, owner, true)
    element.style.visibility = 'hidden'
    element.setAttribute('aria-hidden', 'true')
    element.inert = true
    await Promise.resolve()
    setPageHeld(element, owner, false)
    expect(element.style.visibility).toBe('hidden')
    expect(element.getAttribute('aria-hidden')).toBe('true')
    expect(element.inert).toBe(true)
  })

  it('keeps what the page wrote while a second owner joins and leaves', () => {
    const element = placed()
    const other = {}
    setPageHeld(element, owner, true)
    element.style.visibility = 'hidden'
    element.style.display = 'grid'
    setPageHeld(element, other, true, true)
    expect(element.style.display).toBe('none')
    setPageHeld(element, other, false)
    expect(element.style.display).toBe('grid')
    setPageHeld(element, owner, false)
    expect(element.style.visibility).toBe('hidden')
    expect(element.style.getPropertyPriority('visibility')).toBe('')
    expect(element.style.display).toBe('grid')
  })

  it('keeps what a focusout listener writes as the hold moves focus off the element', () => {
    const element = placed()
    const field = document.createElement('input')
    element.append(field)
    field.focus()
    field.addEventListener('focusout', () => element.setAttribute('aria-hidden', 'true'))
    setPageHeld(element, owner, true)
    setPageHeld(element, owner, false)
    expect(element.getAttribute('aria-hidden')).toBe('true')
  })

  it('leaves the element unheld when a focusout listener releases the hold that blurs it', () => {
    const element = placed()
    const field = document.createElement('input')
    element.append(field)
    field.focus()
    field.addEventListener('focusout', () => setPageHeld(element, owner, false))
    setPageHeld(element, owner, true)
    expect(element.hasAttribute(HELD_PAGE_ATTRIBUTE)).toBe(false)
    expect(element.style.visibility).toBe('')
    expect(element.inert).toBe(false)
  })

  it('saves the author\'s state once when held again, and moves display with the layout choice', () => {
    const element = placed()
    element.style.display = 'flex'
    setPageHeld(element, owner, true)
    setPageHeld(element, owner, true, true)
    expect(element.style.display).toBe('none')
    expect(element.getAttribute(HELD_PAGE_ATTRIBUTE)).toBe('paint')
    setPageHeld(element, owner, true)
    expect(element.style.display).toBe('flex')
    setPageHeld(element, owner, true, true)
    setPageHeld(element, owner, false)
    expect(element.style.display).toBe('flex')
    expect(element.style.visibility).toBe('')
  })

  it('shows held content as the author styled it for one read and holds it again after', () => {
    const outer = placed()
    const inner = document.createElement('p')
    inner.style.visibility = 'visible'
    inner.style.display = 'inline'
    outer.append(inner)
    setPageHeld(inner, owner, true, true)
    const seen = withPageHoldsLifted(outer, () => [inner.style.visibility, inner.style.display, inner.style.opacity])
    expect(seen).toEqual(['visible', 'inline', ''])
    expect(inner.style.visibility).toBe('hidden')
    expect(inner.style.display).toBe('none')
    expect(inner.style.opacity).toBe('0')
  })

  it('keeps what the page wrote during the hold through a lift', () => {
    const element = placed()
    setPageHeld(element, owner, true)
    element.style.visibility = 'visible'
    withPageHoldsLifted(element, () => element.getBoundingClientRect())
    expect(element.style.visibility).toBe('visible')
  })

  it('names its own writes, a lift\'s included, and not the page\'s', () => {
    const element = placed()
    const watch = recorder(element)
    setPageHeld(element, owner, true)
    withPageHoldsLifted(element, () => element.getBoundingClientRect())
    expect(watch.take().filter(record => !isPageHoldWrite(record))).toEqual([])
    element.setAttribute('aria-label', 'changed')
    element.style.color = 'blue'
    expect(watch.take().filter(record => !isPageHoldWrite(record)).map(record => record.attributeName).sort()).toEqual(['aria-label', 'style'])
    setPageHeld(element, owner, false)
    expect(watch.take().filter(record => !isPageHoldWrite(record))).toEqual([])
    watch.stop()
  })

  it('moves focus off what it hides while it writes, and gives it back at release when focus is free', () => {
    const element = placed()
    const field = document.createElement('input')
    element.append(field)
    field.focus()
    const blurs: boolean[] = []
    field.addEventListener('focusout', () => blurs.push(pageHoldWriting()))
    setPageHeld(element, owner, true)
    expect(document.activeElement).not.toBe(field)
    expect(blurs).toEqual([true])
    setPageHeld(element, owner, false)
    expect(document.activeElement).toBe(field)
  })

  it('hides a box without making its content transparent, inert or hidden from assistive technology', () => {
    const box = placed()
    const field = document.createElement('input')
    box.append(field)
    field.focus()
    box.style.display = 'flex'
    setPageBoxHeld(box, owner, true)
    expect(box.style.visibility).toBe('hidden')
    expect(box.style.display).toBe('flex')
    expect(box.style.opacity).toBe('')
    expect(box.inert).toBe(false)
    expect(box.hasAttribute('aria-hidden')).toBe(false)
    expect(document.activeElement).toBe(field)
    setPageBoxHeld(box, owner, true, true)
    expect(box.style.display).toBe('contents')
    expect(withPageHoldsLifted(box, () => [box.style.visibility, box.style.display])).toEqual(['', 'flex'])
    expect(box.style.display).toBe('contents')
    setPageBoxHeld(box, owner, false)
    expect([box.style.visibility, box.style.display]).toEqual(['', 'flex'])
    expect(box.hasAttribute(HELD_PAGE_ATTRIBUTE)).toBe(false)
  })

  it('refuses to hold one element both as a box and as content', () => {
    const element = placed()
    setPageHeld(element, owner, true)
    expect(() => setPageBoxHeld(element, {}, true)).toThrow('either as a box')
  })

  it('leaves focus where the reader moved it during the hold', () => {
    const element = placed()
    const field = document.createElement('input')
    element.append(field)
    const elsewhere = document.createElement('input')
    document.body.append(elsewhere)
    field.focus()
    setPageHeld(element, owner, true)
    elsewhere.focus()
    setPageHeld(element, owner, false)
    expect(document.activeElement).toBe(elsewhere)
  })
})
