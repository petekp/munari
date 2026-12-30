// @vitest-environment happy-dom
import { afterEach, expect, test } from 'vitest'
import { installPageCopy, scrollPageCopy, updatePageCopy, type PageCopy, type PageCopyRole } from './pageCopy'
import { watchPageCopyChanges } from './pageCopyChanges'

const ROLES: PageCopyRole[] = ['capture', 'placeholder']

const CONTENT = '<h2 class="title">Orders</h2><ul><li>One</li><li>Two</li><li>Three</li></ul>'
  + '<input class="name" value="a"><input class="done" type="checkbox"><textarea>note</textarea>'
  + '<select><option>x</option><option>y</option></select><style>.title { color: red }</style><canvas></canvas><p>tail</p>'

function follow(role: PageCopyRole) {
  const live = document.createElement('section')
  live.innerHTML = CONTENT
  const parent = document.createElement('div')
  document.body.append(live, parent)
  const page = installPageCopy(live, role, parent)
  const changes = watchPageCopyChanges(live, () => {})
  const update = (force = false) => updatePageCopy(page, changes.take(), force)
  return { live, page, update }
}

function find<T extends Element>(root: Element, selector: string, kind: new () => T): T {
  const found = root.querySelector(selector)
  if (!(found instanceof kind)) throw new Error(`no ${selector}`)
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

function expectFresh(page: PageCopy) {
  const fresh = installPageCopy(page.live, page.role, document.createElement('div'))
  expect(linesOf(page.node)).toEqual(linesOf(fresh.node))
}

const list = (live: HTMLElement) => find(live, 'ul', HTMLUListElement)
const CHANGES: [string, (live: HTMLElement) => void][] = [
  ['an attribute', (live) => { find(live, 'h2', HTMLHeadingElement).className = 'title big' }],
  ['an inline style', (live) => { find(live, 'h2', HTMLHeadingElement).style.color = 'blue' }],
  ['an attribute of the root', (live) => { live.className = 'wide'; live.style.width = '40px' }],
  ['text', (live) => { const text = live.querySelector('li')?.firstChild; if (text) text.nodeValue = 'Uno' }],
  ['a replaced text', (live) => { find(live, 'li', HTMLLIElement).textContent = 'Uno' }],
  ['an added row, then a change inside it', (live) => { const row = document.createElement('li'); list(live).prepend(row); row.append('Zero'); row.className = 'new' }],
  ['a removed row', (live) => { list(live).children[1]?.remove() }],
  ['reversed rows', (live) => { list(live).append(...[...list(live).children].reverse()) }],
  ['a row that changes and leaves', (live) => { const row = find(live, 'li', HTMLLIElement); row.className = 'gone'; row.remove() }],
  ['a row moved out of its list', (live) => { live.append(find(live, 'li', HTMLLIElement)) }],
  ['an element wrapped in another', (live) => { const wrap = document.createElement('div'); const title = find(live, 'h2', HTMLHeadingElement); title.replaceWith(wrap); wrap.append(title); title.className = 'inner' }],
  ['a typed value', (live) => { find(live, '.name', HTMLInputElement).value = 'typed' }],
  ['a checkbox', (live) => { find(live, '.done', HTMLInputElement).checked = true }],
  ['a mixed checkbox', (live) => { find(live, '.done', HTMLInputElement).indeterminate = true }],
  ['a textarea', (live) => { find(live, 'textarea', HTMLTextAreaElement).value = 'longer' }],
  ['a picked option', (live) => { find(live, 'select', HTMLSelectElement).selectedIndex = 1 }],
  ['an added option', (live) => { const select = find(live, 'select', HTMLSelectElement); select.append(document.createElement('option')); select.selectedIndex = 2 }],
  ['a stylesheet', (live) => { find(live, 'style', HTMLStyleElement).textContent = '.title { color: green }' }],
  ['all of the content', (live) => { live.innerHTML = '<p>Empty</p>' }],
]

afterEach(() => { document.body.replaceChildren() })

test.each(ROLES.flatMap((role) => CHANGES.map(([name, change]) => [role, name, change] as const)))('the %s copy equals a fresh one after a change to %s', (role, _, change) => {
  const { live, page, update } = follow(role)
  change(live)
  update()
  expectFresh(page)
})

test.each(ROLES)('the %s copy equals a fresh one after each change in turn', (role) => {
  const { live, page, update } = follow(role)
  for (const [, change] of CHANGES) {
    change(live)
    update()
    expectFresh(page)
  }
})

test('a child added to an element that then leaves is never copied', () => {
  let made = 0
  customElements.define('page-copy-count', class extends HTMLElement { constructor() { super(); made++ } })
  const { live, page, update } = follow('placeholder')
  const row = find(live, 'li', HTMLLIElement)
  row.append(document.createElement('page-copy-count'))
  row.remove()
  update()
  expect(made).toBe(1)
  expectFresh(page)
})

test('a new placeholder takes the place of the last one in one step', () => {
  const { live, page } = follow('placeholder')
  const slot = page.node.parentElement
  if (!slot) throw new Error('the copy has no parent')
  const observer = new MutationObserver(() => {})
  observer.observe(slot, { childList: true })
  const next = installPageCopy(live, 'placeholder', slot, page)
  expect([...slot.children]).toEqual([next.node])
  const steps = observer.takeRecords().map(({ addedNodes, removedNodes }) => [addedNodes.length, removedNodes.length])
  expect(steps[0]?.[0]).toBe(1)
})

test('the copy equals a fresh one after every change arrives at once', () => {
  const { live, page, update } = follow('capture')
  for (const [, change] of CHANGES) change(live)
  update()
  expectFresh(page)
})

test.each(ROLES)('hovering and pressing a control keeps every element of the %s copy', (role) => {
  const { live, page, update } = follow(role)
  const kept = 'h2, li, input, textarea, select, option, p'
  const before = [...page.node.querySelectorAll(kept)]
  const field = find(live, '.name', HTMLInputElement)
  for (const state of ['data-hover', 'data-active']) {
    field.setAttribute(state, '')
    update()
    expect(find(page.node, '.name', HTMLInputElement).hasAttribute(state)).toBe(true)
    expect([...page.node.querySelectorAll(kept)]).toEqual(before)
  }
})

test('only the capture root\'s copy takes scroll offsets, and a list back at its start returns there', () => {
  const capture = follow('capture')
  const placeholder = follow('placeholder')
  for (const { live, page, update } of [capture, placeholder]) {
    list(live).scrollTop = 120
    scrollPageCopy(page, list(live))
    expect(list(page.node).scrollTop).toBe(page.role === 'capture' ? 120 : 0)
    list(live).scrollTop = 0
    update(true)
    expect(list(page.node).scrollTop).toBe(0)
  }
})
