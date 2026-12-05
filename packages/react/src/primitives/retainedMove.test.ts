// @vitest-environment happy-dom
// What a handoff carries when the browser cannot move a node in place.
//
// The fallback is invisible when it breaks: the content arrives, looks right,
// and has quietly lost the caret the reader was typing into. Safari is the
// browser that takes this path (platform.md #29), so nothing in a Chrome run
// would catch a regression here.

import { afterEach, describe, expect, it } from 'vitest'
import { moveRetained } from './retainedMove'

const descriptor = Object.getOwnPropertyDescriptor(Element.prototype, 'moveBefore')

afterEach(() => {
  if (descriptor) Object.defineProperty(Element.prototype, 'moveBefore', descriptor)
  else Reflect.deleteProperty(Element.prototype, 'moveBefore')
  document.body.replaceChildren()
})

function rig() {
  const home = document.createElement('div')
  const away = document.createElement('div')
  const content = document.createElement('div')
  content.innerHTML = '<input><div class="scroller"></div>'
  home.append(content)
  document.body.append(home, away)
  return { home, away, content }
}

function textRig() {
  const parts = rig()
  const paragraph = document.createElement('p')
  paragraph.textContent = 'The quick brown fox jumps over the lazy dog'
  parts.content.append(paragraph)
  const text = paragraph.firstChild
  if (!text) throw new Error('The paragraph has no text node')
  return { ...parts, text }
}

function selectionEnds() {
  const selection = getSelection()
  return [selection?.anchorNode, selection?.anchorOffset, selection?.focusNode, selection?.focusOffset]
}

describe('a retained move', () => {
  it('carries focus, selection and scroll where the node cannot move in place', () => {
    Reflect.deleteProperty(Element.prototype, 'moveBefore')
    const { away, content } = rig()
    const field = content.querySelector('input')!
    const scroller = content.querySelector('.scroller')!
    field.value = 'typed here'
    field.focus()
    field.setSelectionRange(2, 6, 'backward')
    scroller.scrollTop = 120
    content.scrollLeft = 40
    // Model selection and scroll loss that happy-dom does not reproduce.
    Object.defineProperty(away, 'insertBefore', { value(this: Element, node: Node, before: Node | null) {
      const moved = Node.prototype.insertBefore.call(this, node, before)
      field.blur()
      field.setSelectionRange(0, 0)
      scroller.scrollTop = 0
      content.scrollLeft = 0
      return moved
    } })

    moveRetained(content, away)

    expect(content.parentElement).toBe(away)
    expect(field.value).toBe('typed here')
    expect(document.activeElement).toBe(field)
    expect([field.selectionStart, field.selectionEnd, field.selectionDirection]).toEqual([2, 6, 'backward'])
    expect(scroller.scrollTop).toBe(120)
    expect(content.scrollLeft).toBe(40)
  })

  it('leaves focus alone when nothing inside the moved content held it', () => {
    Reflect.deleteProperty(Element.prototype, 'moveBefore')
    const { away, content } = rig()
    const outside = document.createElement('input')
    document.body.append(outside)
    outside.focus()

    moveRetained(content, away)

    // Restoring focus unconditionally would steal it from the page.
    expect(document.activeElement).toBe(outside)
  })

  it('keeps a backward text selection inside the content where the node cannot move in place', () => {
    Reflect.deleteProperty(Element.prototype, 'moveBefore')
    const { away, content, text } = textRig()
    getSelection()?.setBaseAndExtent(text, 20, text, 4)
    Object.defineProperty(away, 'insertBefore', { value(this: Element, node: Node, before: Node | null) {
      const moved = Node.prototype.insertBefore.call(this, node, before)
      getSelection()?.collapse(content, 0)
      return moved
    } })

    moveRetained(content, away)

    expect(selectionEnds()).toEqual([text, 20, text, 4])
  })

  it('keeps a backward text selection inside the content when the node moves in place', () => {
    Object.defineProperty(Element.prototype, 'moveBefore', {
      configurable: true,
      value(this: Element, node: Node, before: Node | null) {
        this.insertBefore(node, before)
        getSelection()?.collapse(node, 0)
      },
    })
    const { away, content, text } = textRig()
    getSelection()?.setBaseAndExtent(text, 20, text, 4)

    moveRetained(content, away)

    expect(content.parentElement).toBe(away)
    expect(selectionEnds()).toEqual([text, 20, text, 4])
  })

  it('leaves a selection that reaches outside the moved content alone', () => {
    Reflect.deleteProperty(Element.prototype, 'moveBefore')
    const { away, content, text } = textRig()
    const outside = document.createElement('p')
    outside.textContent = 'Outside the Surface'
    document.body.append(outside)
    const outsideText = outside.firstChild
    if (!outsideText) throw new Error('The outside paragraph has no text')
    getSelection()?.setBaseAndExtent(outsideText, 3, text, 4)
    Object.defineProperty(away, 'insertBefore', { value(this: Element, node: Node, before: Node | null) {
      const moved = Node.prototype.insertBefore.call(this, node, before)
      getSelection()?.collapse(outsideText, 3)
      return moved
    } })

    moveRetained(content, away)

    expect(selectionEnds()).toEqual([outsideText, 3, outsideText, 3])
  })

  it('moves the node in place when the browser can', () => {
    const moved: Element[] = []
    Object.defineProperty(Element.prototype, 'moveBefore', {
      configurable: true,
      value(this: Element, node: Node, before: Node | null) {
        moved.push(this)
        this.insertBefore(node, before)
      },
    })
    const { away, content } = rig()

    moveRetained(content, away)

    expect(moved).toEqual([away])
    expect(content.parentElement).toBe(away)
  })
})
