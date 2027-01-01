// @vitest-environment happy-dom
import { setPageHeld } from '@munari/core'
import { afterEach, expect, it } from 'vitest'
import { ELEMENT_COPY_LIMIT } from './elementCopyContract'
import { buildElementCopy, ElementCopyRefused } from './elementCopy'

afterEach(() => { document.body.innerHTML = '' })

function placed(element: HTMLElement, rect: { left: number; top: number; width: number; height: number }) {
  element.getBoundingClientRect = () => DOMRect.fromRect({ x: rect.left, y: rect.top, width: rect.width, height: rect.height })
  document.body.append(element)
  return element
}

function query<T extends Element>(root: ParentNode, selector: string, type: new () => T): T {
  const found = root.querySelector(selector)
  if (!(found instanceof type)) throw new Error(`No ${selector} in the copy`)
  return found
}

async function refusal(promise: Promise<unknown>): Promise<ElementCopyRefused> {
  const error = await promise.then(() => null, (cause: unknown) => cause)
  if (!(error instanceof ElementCopyRefused)) throw new Error('The copy was not refused')
  return error
}

it('copies current form values without moving, renaming, or making the native form inert', async () => {
  const source = placed(document.createElement('div'), { left: 0, top: 0, width: 320, height: 180 })
  source.id = 'native-form'
  source.innerHTML = '<form><input id="name" value="initial"><input type="checkbox"><textarea>old</textarea></form>'
  query(source, 'input', HTMLInputElement).value = 'edited'
  query(source, '[type=checkbox]', HTMLInputElement).checked = true
  query(source, 'textarea', HTMLTextAreaElement).value = 'new note'
  const copied = await buildElementCopy(source)
  expect(query(copied.root, 'input', HTMLInputElement).value).toBe('edited')
  expect(query(copied.root, '[type=checkbox]', HTMLInputElement).checked).toBe(true)
  expect(query(copied.root, 'textarea', HTMLTextAreaElement).value).toBe('new note')
  expect(copied.root.querySelector('[id]')).toBeNull()
  expect(source.parentElement).toBe(document.body)
  expect(source.id).toBe('native-form')
  expect(source.inert).toBeFalsy()
})

it('keeps the box at full precision, on the page\'s device-pixel phase, inside a store 2 px larger', async () => {
  const source = placed(document.createElement('div'), { left: 10.25, top: 4.5, width: 159.828125, height: 40.015625 })
  const copied = await buildElementCopy(source)
  expect(copied.box).toEqual({ x: 0.25, y: 0.5, width: 159.828125, height: 40.015625 })
  expect(copied.size).toEqual([161.828125, 42.015625])
  expect(copied.root.style.width).toBe('159.828125px')
  expect(copied.root.style.left).toBe('0.25px')
})

it('rejects custom elements before cloning can run their constructors a second time', async () => {
  let constructed = 0
  customElements.define('copy-fixture', class extends HTMLElement { constructor() { super(); constructed++ } })
  const source = placed(document.createElement('div'), { left: 0, top: 0, width: 320, height: 180 })
  source.append(document.createElement('copy-fixture'))
  expect((await refusal(buildElementCopy(source))).code).toBe('unsupported-content')
  expect(constructed).toBe(1)
  expect((await buildElementCopy(source, { exclude: 'copy-fixture' })).root.children).toHaveLength(0)
})

it('rejects a frameset, whose handler attributes are its window\'s', async () => {
  const source = placed(document.createElement('div'), { left: 0, top: 0, width: 320, height: 180 })
  source.append(document.createElement('frameset'))
  expect((await refusal(buildElementCopy(source))).code).toBe('unsupported-content')
})

it('copies a held element inside the subtree as the page shows it without the hold, and leaves the hold on the page', async () => {
  const source = placed(document.createElement('div'), { left: 0, top: 0, width: 320, height: 180 })
  const inner = document.createElement('p')
  source.append(inner)
  setPageHeld(inner, {}, true)
  const copied = await buildElementCopy(source)
  const copiedInner = query(copied.root, 'p', HTMLParagraphElement)
  expect(copiedInner.style.visibility).not.toBe('hidden')
  expect(inner.style.visibility).toBe('hidden')
  expect(inner.inert).toBe(true)
})

it('keeps the text of a focusable region or an editable block reachable and takes away its focus, and makes only its controls inert', async () => {
  const source = placed(document.createElement('section'), { left: 0, top: 0, width: 320, height: 180 })
  source.tabIndex = -1
  source.innerHTML = '<div tabindex="0"><p>text</p></div><div contenteditable="true"><p>notes</p></div><button>Send</button>'
  const copied = await buildElementCopy(source)
  for (const paragraph of copied.root.querySelectorAll('p')) expect(paragraph.closest('[inert]')).toBeNull()
  expect(copied.root.querySelector('[tabindex], [contenteditable]')).toBeNull()
  expect(copied.root.hasAttribute('tabindex')).toBe(false)
  expect(query(copied.root, 'button', HTMLButtonElement).inert).toBe(true)
})

it('refuses a table row, which lays out only inside its table', async () => {
  const table = document.createElement('table')
  const row = table.createTBody().insertRow()
  row.insertCell().textContent = 'cell'
  placed(table, { left: 0, top: 0, width: 320, height: 20 })
  expect((await refusal(buildElementCopy(row))).code).toBe('table-part')
})

it('refuses content past the element limit before copying any of it', async () => {
  const source = placed(document.createElement('div'), { left: 0, top: 0, width: 320, height: 180 })
  source.append(...Array.from({ length: ELEMENT_COPY_LIMIT }, () => document.createElement('span')))
  expect((await refusal(buildElementCopy(source))).code).toBe('content-too-large')
})

it('counts only the elements a copy holds toward the limit, leaving out excluded subtrees', async () => {
  const source = placed(document.createElement('div'), { left: 0, top: 0, width: 320, height: 180 })
  const preview = document.createElement('aside')
  preview.className = 'preview'
  preview.append(...Array.from({ length: ELEMENT_COPY_LIMIT }, () => document.createElement('span')))
  source.append(document.createElement('p'), preview)
  const copied = await buildElementCopy(source, { exclude: '.preview' })
  expect(copied.root.querySelectorAll('span')).toHaveLength(0)
  expect((await refusal(buildElementCopy(source))).code).toBe('content-too-large')
})

it('numbers a copied list item as the page does', async () => {
  const list = document.createElement('ol')
  list.start = 3
  list.innerHTML = '<li>a</li><li value="7">b</li><li>c</li>'
  placed(list, { left: 0, top: 0, width: 320, height: 60 })
  const item = list.children[2]
  if (!(item instanceof HTMLLIElement)) throw new Error('No third item')
  item.getBoundingClientRect = () => DOMRect.fromRect({ width: 320, height: 20 })
  const copied = await buildElementCopy(item)
  expect(copied.root.getAttribute('value')).toBe('8')
})

it('discards a build the page changed between its slices and copies the changed page', async () => {
  const source = placed(document.createElement('div'), { left: 0, top: 0, width: 320, height: 180 })
  source.append(...Array.from({ length: ELEMENT_COPY_LIMIT - 2 }, (_, index) => {
    const span = document.createElement('span')
    span.textContent = `item ${index}`
    return span
  }))
  const building = buildElementCopy(source)
  const first = source.firstElementChild
  if (!first) throw new Error('No first item')
  await new Promise(resolve => setTimeout(resolve, 0))
  first.textContent = 'changed'
  const copied = await building
  expect(copied.root.firstElementChild?.textContent).toBe('changed')
})

it.each([['aria-valuenow', 0], ['data-private', 1]])('between its slices, a write of %s restarts the build %i times', async (name, times) => {
  const source = placed(document.createElement('div'), { left: 0, top: 0, width: 320, height: 180 })
  source.append(...Array.from({ length: ELEMENT_COPY_LIMIT - 2 }, () => document.createElement('span')))
  document.body.append(source)
  let restarts = 0
  const building = buildElementCopy(source, { exclude: '[data-private]', onRestart: () => { restarts += 1 } })
  await new Promise(resolve => setTimeout(resolve, 0))
  source.lastElementChild?.setAttribute(name, '1')
  await building
  expect(restarts).toBe(times)
})

it('refuses with content-too-large when a restarted build grew past the element limit', async () => {
  const source = placed(document.createElement('div'), { left: 0, top: 0, width: 320, height: 180 })
  source.append(...Array.from({ length: ELEMENT_COPY_LIMIT - 2 }, () => document.createElement('span')))
  let restarts = 0
  const building = buildElementCopy(source, { onRestart: () => { restarts += 1 } })
  await new Promise(resolve => setTimeout(resolve, 0))
  source.append(document.createElement('span'), document.createElement('span'))
  expect((await refusal(building)).code).toBe('content-too-large')
  expect(restarts).toBeGreaterThan(0)
})

it('allows growth inside an excluded subtree across a restarted build', async () => {
  const source = placed(document.createElement('div'), { left: 0, top: 0, width: 320, height: 180 })
  const preview = document.createElement('aside')
  preview.className = 'preview'
  source.append(preview, ...Array.from({ length: ELEMENT_COPY_LIMIT - 3 }, () => document.createElement('span')))
  let restarts = 0
  const building = buildElementCopy(source, { exclude: '.preview', onRestart: () => { restarts += 1 } })
  await new Promise(resolve => setTimeout(resolve, 0))
  preview.append(...Array.from({ length: 10 }, () => document.createElement('span')))
  const copied = await building
  expect(copied.root.querySelectorAll('.preview')).toHaveLength(0)
  expect(restarts).toBeGreaterThan(0)
})

it('refuses an inline element, which can break across lines', async () => {
  const line = document.createElement('p')
  const span = document.createElement('span')
  span.style.display = 'inline'
  span.textContent = 'inline words'
  line.append(span)
  placed(line, { left: 0, top: 0, width: 320, height: 20 })
  span.getBoundingClientRect = () => DOMRect.fromRect({ width: 80, height: 20 })
  expect((await refusal(buildElementCopy(span))).code).toBe('no-single-box')
})
