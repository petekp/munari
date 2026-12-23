// @vitest-environment happy-dom
import { afterEach, expect, test } from 'vitest'
import { createVisualCopy } from './domSnapshot'
import { buildElementCopy } from './elementCopy'
import { installCopy } from './installCopy'
import { installHeldCopy, snapshotPageContent } from './surface/surfacePageSnapshot'

type Install = (live: HTMLElement, parent: HTMLElement) => Promise<HTMLElement>
type Replace = (original: Element) => Element | null | undefined

function installVisual(live: HTMLElement, parent: HTMLElement, replace?: Replace): HTMLElement {
  const copy = createVisualCopy(live, { replace })
  if (copy.refused !== undefined) throw new Error(`the visual copy refused: ${copy.refused}`)
  return copy.installIn(parent)
}

function shownIn(parent: HTMLElement): HTMLElement {
  const shown = parent.firstElementChild
  if (!(shown instanceof HTMLElement)) throw new Error('the parent shows no copy')
  return shown
}

const visualCopy: [string, Install] = ['a visual copy', async (live, parent) => installVisual(live, parent)]
const surfaceCopy: [string, Install] = ['a Surface\'s copy', async (live, parent) => {
  installHeldCopy(live, parent, snapshotPageContent(live, null))
  return shownIn(parent)
}]
const elementCopy: [string, Install] = ['an element\'s copy', async (live, parent) => {
  const copy = await buildElementCopy(live)
  return installCopy(parent, copy.root, copy).node
}]

function fixture(html: string) {
  const live = document.createElement('section')
  live.innerHTML = html
  live.getBoundingClientRect = () => DOMRect.fromRect({ x: 0, y: 0, width: 320, height: 180 })
  const parent = document.createElement('div')
  document.body.append(live, parent)
  return { live, parent }
}

function find(root: Element, selector: string): Element {
  const found = root.querySelector(selector)
  if (!found) throw new Error(`no ${selector}`)
  return found
}

function fieldStateOf(element: Element): string {
  if (element instanceof HTMLInputElement) return `${element.value}|${element.checked}|${element.indeterminate}`
  if (element instanceof HTMLTextAreaElement) return element.value
  if (element instanceof HTMLSelectElement) return Array.from(element.options, (option) => option.selected).join()
  return ''
}

function linesOf(node: Node): string[] {
  if (!(node instanceof Element)) return [`${node.nodeName} ${node.nodeValue}`]
  const attributes = Array.from(node.attributes, ({ name, value }) => `${name}="${value}"`).sort().join(' ')
  return [`<${node.nodeName} ${attributes}> ${fieldStateOf(node)}`, ...[...node.childNodes].flatMap(linesOf), `</${node.nodeName}>`]
}

afterEach(() => { document.body.replaceChildren() })

test.each([visualCopy, surfaceCopy, elementCopy])('hovering and pressing a control adds no element to %s', async (_, install) => {
  const { live, parent } = fixture('<p>Total</p><button>Send</button><a href="#more">More</a>')
  const shown = await install(live, parent)
  const before = [shown, ...shown.querySelectorAll('*')]
  const button = find(live, 'button')
  for (const state of ['data-hover', 'data-active']) {
    button.setAttribute(state, '')
    const refreshed = await install(live, parent)
    expect(find(refreshed, 'button').hasAttribute(state)).toBe(true)
    expect([refreshed, ...refreshed.querySelectorAll('*')]).toEqual(before)
  }
})

test.each([visualCopy, surfaceCopy])('%s updated to new content equals a fresh copy of it', async (_, install) => {
  const contents = [
    '<p class="a" title="x">One</p><input value="1"><select><option>a</option><option selected>b</option></select>',
    '<p>Two</p><!--note--><input type="checkbox" checked><select><option selected>a</option><option>b</option></select>',
    '<h2>New</h2><p class="b">Two</p>text<textarea>note</textarea><input value="2"><select multiple><option selected>a</option><option selected>c</option></select>',
    '<ul><li>1</li><li>2</li><li>3</li></ul>',
    '<ul><li>0</li><li>2</li></ul><svg viewBox="0 0 1 1"><path d="M0 0"></path></svg>',
  ]
  const { live, parent } = fixture('')
  for (const content of [...contents, ...[...contents].reverse()]) {
    live.innerHTML = content
    const field = live.querySelector('textarea, input')
    if (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) field.value = 'typed'
    const updated = await install(live, parent)
    const fresh = await install(live, fixture('').parent)
    expect(linesOf(updated)).toEqual(linesOf(fresh))
  }
})

test('the controls around a canvas stay the same nodes while the canvas is replaced', () => {
  const { live, parent } = fixture('<canvas></canvas><button>Back</button><canvas></canvas><button>Next</button>')
  const shown = installVisual(live, parent)
  const before = [...shown.children]
  const after = [...installVisual(live, parent).children]
  expect(after.map((child, index) => child === before[index])).toEqual([false, true, false, true])
})

test('a control stays the same node when content is added on both sides of it', () => {
  const { live, parent } = fixture('<button>Send</button><p>Total</p><i>now</i>')
  const button = find(installVisual(live, parent), 'button')
  live.innerHTML = '<p>Hint</p><button>Send</button><p>Total</p><b>new</b>'
  const refreshed = installVisual(live, parent)
  expect(find(refreshed, 'button') === button).toBe(true)
  expect(refreshed.textContent).toBe('HintSendTotalnew')
})

test('a copy that is itself a canvas is replaced', () => {
  const { live, parent } = fixture('')
  const canvas = document.createElement('canvas')
  live.append(canvas)
  const shown = installVisual(canvas, parent)
  expect(installVisual(canvas, parent) === shown).toBe(false)
})

test('a stand-in goes in as it is, whether a refresh returns the same element or a new one', () => {
  const { live, parent } = fixture('<i></i><button>Play</button><i></i>')
  const same = document.createElement('div')
  same.append('picture')
  let made: Element[] = []
  const replace: Replace = (original) => {
    if (original.localName !== 'i') return undefined
    const standIn = original === live.firstElementChild ? same : document.createElement('div')
    made.push(standIn)
    return standIn
  }
  const button = find(installVisual(live, parent, replace), 'button')
  for (let refresh = 0; refresh < 2; refresh++) {
    made = []
    const [first, second, third] = installVisual(live, parent, replace).children
    expect([first, third]).toEqual(made)
    expect(second === button).toBe(true)
  }
  expect(same.textContent).toBe('picture')
})
