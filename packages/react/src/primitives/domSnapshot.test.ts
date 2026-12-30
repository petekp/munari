// @vitest-environment happy-dom
import { afterEach, expect, test } from 'vitest'
import { createVisualCopy } from './visualCopy'
import { buildElementCopy } from './elementCopy'
import { installPageCopy } from './surface/pageCopy'
import { unsupportedSnapshot } from './surface/surfacePageSnapshot'

function liveField(inputAttributes = '') {
  const form = document.createElement('form')
  form.id = 'signup'
  const root = document.createElement('section')
  root.innerHTML = `<label for="name">To</label><input id="name" name="name" ${inputAttributes}><output for="name">0</output>`
  root.getBoundingClientRect = () => DOMRect.fromRect({ x: 0, y: 0, width: 320, height: 180 })
  document.body.append(form, root)
  const input = root.querySelector('input')
  const label = root.querySelector('label')
  if (!input || !label) throw new Error('fixture has no input or label')
  return { form, root, input, label }
}

async function twoCopies(root: HTMLElement, copy: (root: HTMLElement) => Promise<HTMLElement>) {
  const copies = [await copy(root), await copy(root)]
  document.body.append(...copies)
  for (const landed of copies) {
    expect(landed.querySelectorAll('label, input')).toHaveLength(2)
    expect(landed.querySelectorAll('[id]:not([id=""]), [for]:not([for=""]), [form]:not([form=""])')).toHaveLength(0)
  }
}

afterEach(() => { document.body.replaceChildren() })

function copyNode(root: HTMLElement, replace?: (original: Element) => Element | null | undefined) {
  const copy = createVisualCopy(root, { replace })
  if (copy.refused !== undefined) throw new Error(`the visual copy refused: ${copy.refused}`)
  return copy.node
}

const placeholderPath: [string, (root: HTMLElement) => Promise<HTMLElement>] = ['a Three.js page copy', async root => installPageCopy(root, 'placeholder', document.createElement('div')).node]
const visualPath: [string, (root: HTMLElement) => Promise<HTMLElement>] = ['a visual copy', async root => copyNode(root)]
const elementPath: [string, (root: HTMLElement) => Promise<HTMLElement>] = ['an element copy', async root => (await buildElementCopy(root)).root]

test.each([placeholderPath, visualPath, elementPath])('%s leaves the live input its one label', async (_, copy) => {
  const { root, input, label } = liveField()
  await twoCopies(root, copy)
  expect([...(input.labels ?? [])]).toEqual([label])
})

test.each([visualPath, elementPath])('%s adds no control to the live form', async (_, copy) => {
  const { form, root, input } = liveField('form="signup"')
  await twoCopies(root, copy)
  expect([...form.elements]).toEqual([input])
})

function fixture(html: string) {
  const root = document.createElement('section')
  root.innerHTML = html
  document.body.append(root)
  return root
}

test('both bindings refuse a video holding opaque content as opaque, with or without replace', () => {
  const root = fixture('<video><iframe></iframe></video>')
  expect(unsupportedSnapshot(root)).toBe('unsupported-content')
  expect(createVisualCopy(root).refused).toBe('unsupported-content')
  expect(createVisualCopy(root, { replace: () => undefined }).refused).toBe('unsupported-content')
  const video = root.querySelector('video')
  if (!video) throw new Error('the fixture has no video')
  expect(createVisualCopy(video, { replace: () => undefined }).refused).toBe('unsupported-content')
})

test.each([placeholderPath, visualPath])('%s carries no inline handler and keeps ordinary on-prefixed attributes', async (_, copyOf) => {
  const root = fixture('<button onclick="window.clicked = true" one="kept">Send</button><img onload="window.loaded = true" alt=""><svg><animate onend="window.ended = true"></animate><rect one="kept"></rect></svg>')
  const copy = await copyOf(root)
  expect(copy.querySelector('[onclick], [onload], [onend]')).toBeNull()
  expect(copy.querySelector('button')?.getAttribute('one')).toBe('kept')
  expect(copy.querySelector('rect')?.getAttribute('one')).toBe('kept')
})

test.each([placeholderPath, visualPath])('%s joins no live radio group, accordion, fragment link, image map or document named property', async (_, copyOf) => {
  const root = fixture('<form><input type="radio" name="size" checked></form><details name="faq" open></details><img name="logo" alt=""><a name="top"></a><map name="routes"></map>')
  const copy = await copyOf(root)
  expect(copy.querySelector('input[type="radio"]')?.getAttribute('name')).toBe('')
  expect(copy.querySelector('input[type="radio"]')?.matches(':checked')).toBe(true)
  expect(copy.querySelector('details')?.getAttribute('name')).toBe('')
  expect(copy.querySelector('img')?.getAttribute('name')).toBe('')
  expect(copy.querySelector('a')?.getAttribute('name')).toBe('')
  expect(copy.querySelector('map')?.getAttribute('name')).toBe('')
})

test.each([placeholderPath, visualPath, elementPath])('%s keeps a select with options in an optgroup unselected', async (_, copy) => {
  const root = fixture('<select><optgroup label="g"><option>a</option><option>b</option></optgroup></select>')
  root.getBoundingClientRect = () => DOMRect.fromRect({ x: 0, y: 0, width: 320, height: 40 })
  const select = root.querySelector('select')
  if (!select) throw new Error('the fixture has no select')
  select.selectedIndex = -1
  expect((await copy(root)).querySelector('select')?.selectedIndex).toBe(-1)
})

test.each([elementPath])('%s keeps the selection of an option inside an optgroup', async (_, copy) => {
  const root = fixture('<select><optgroup label="sizes"><option>small</option><option>large</option></optgroup></select>')
  root.getBoundingClientRect = () => DOMRect.fromRect({ x: 0, y: 0, width: 320, height: 40 })
  const select = root.querySelector('select')
  if (!select) throw new Error('fixture has no select')
  select.selectedIndex = 1
  expect((await copy(root)).querySelector('select')?.selectedIndex).toBe(1)
})

test('a visual copy keeps every selection of a multiple select', () => {
  const root = fixture('<select multiple><option>a</option><option selected>b</option><option>c</option></select>')
  const select = root.querySelector('select')
  if (!select) throw new Error('fixture has no select')
  for (const option of select.options) option.selected = option.text !== 'b'
  const copied = copyNode(root).querySelector('select')
  expect(Array.from(copied?.selectedOptions ?? [], option => option.text)).toEqual(['a', 'c'])
})

test('a visual copy refuses content it cannot hold unless replace stands in for it', () => {
  const root = fixture('<p>text</p><iframe></iframe>')
  expect(createVisualCopy(root).refused).toBe('unsupported-content')
  expect(createVisualCopy(fixture('<video></video>')).refused).toBe('video-unsupported')
  const stand = document.createElement('div')
  const copy = copyNode(root, original => (original.localName === 'iframe' ? stand : undefined))
  expect(Array.from(copy.children, child => child.localName)).toEqual(['p', 'div'])
  expect(copy.lastElementChild).toBe(stand)
})

test.each(['<video></video><iframe></iframe>', '<iframe></iframe><video></video>'])('a copy of both bindings refuses %s as content, not as video', html => {
  const root = fixture(html)
  expect(createVisualCopy(root).refused).toBe('unsupported-content')
  expect(createVisualCopy(root, { replace: () => undefined }).refused).toBe('unsupported-content')
  expect(unsupportedSnapshot(root)).toBe('unsupported-content')
})

test('a refused visual copy leaves a stand-in where it was mounted', () => {
  const root = fixture('<video></video><iframe></iframe>')
  const picture = document.createElement('img')
  const mounted = document.createElement('div')
  mounted.append(picture)
  expect(createVisualCopy(root, { replace: original => (original.localName === 'video' ? picture : undefined) }).refused).toBe('unsupported-content')
  expect(picture.parentElement).toBe(mounted)
})

test('a visual copy keeps the selected option when replace leaves an earlier option out', () => {
  const root = fixture('<select><option>a</option><option>b</option><option>c</option></select><select multiple><option>a</option><option>b</option><option>c</option></select>')
  const [single, multiple] = root.querySelectorAll('select')
  if (!single || !multiple) throw new Error('fixture has no selects')
  single.selectedIndex = 1
  for (const option of multiple.options) option.selected = option.text !== 'a'
  const copy = copyNode(root, original => (original.localName === 'option' && original.textContent === 'a' ? null : undefined))
  expect(Array.from(copy.querySelectorAll('select'), select => Array.from(select.selectedOptions, option => option.text))).toEqual([['b'], ['b', 'c']])
})

test('a visual copy copies a template and its children once', () => {
  const root = fixture('<template><p>inside</p></template>')
  const live = root.querySelector('template')
  if (!live) throw new Error('fixture has no template')
  live.append(document.createElement('b'))
  for (const copy of [copyNode(root), copyNode(root, () => undefined)]) {
    const template = copy.querySelector('template')
    expect([template?.content.childElementCount, template?.childElementCount]).toEqual([live.content.childElementCount, live.childElementCount])
  }
})

test('a visual copy refuses content from another document', () => {
  const foreign = document.implementation.createHTMLDocument('').createElement('section')
  expect(() => createVisualCopy(foreign)).toThrow('the root must belong to this document')
})

test('a visual copy leaves out what replace returns null for, with its subtree', () => {
  const root = fixture('<p>kept</p><aside><iframe></iframe></aside><p>also kept</p>')
  const copy = copyNode(root, original => (original.localName === 'aside' ? null : undefined))
  expect(Array.from(copy.children, child => child.textContent)).toEqual(['kept', 'also kept'])
})

test('a visual copy walks on past a replaced last child and copies field state around it', () => {
  const root = fixture('<div><input value="before"><canvas></canvas></div><iframe></iframe><input value="after"><select multiple><option>a</option><option>b</option></select>')
  const live = root.querySelectorAll('input')
  for (const input of live) input.value = `typed ${input.defaultValue}`
  const select = root.querySelector('select')
  if (!select) throw new Error('fixture has no select')
  for (const option of select.options) option.selected = true
  expect(createVisualCopy(root, { replace: original => (original.localName === 'canvas' ? document.createElement('i') : undefined) }).refused).toBe('unsupported-content')
  const copy = copyNode(root, original => (['canvas', 'iframe'].includes(original.localName) ? document.createElement('i') : undefined))
  expect(Array.from(copy.querySelectorAll('input'), input => input.value)).toEqual(['typed before', 'typed after'])
  expect(copy.querySelectorAll('i')).toHaveLength(2)
  expect(copy.querySelector('select')?.selectedOptions).toHaveLength(2)
})

test('a visual copy refuses a root it cannot hold and a replacement taken from the original', () => {
  expect(createVisualCopy(document.createElement('my-card')).refused).toBe('unsupported-content')
  const root = fixture('<p>one</p><p>two</p>')
  const second = root.lastElementChild
  expect(() => createVisualCopy(root, { replace: original => (original === root.firstElementChild ? second : undefined) })).toThrow("replace must return a new element")
  const shared = document.createElement('i')
  expect(() => createVisualCopy(root, { replace: () => shared })).toThrow("replace must return a new element")
})

test('a visual copy inside a live form submits nothing with it', () => {
  const root = fixture('<input name="to" value="Ada"><button name="send" value="1">Send</button>')
  const form = document.createElement('form')
  document.body.append(form)
  form.append(copyNode(root))
  expect([...new FormData(form).keys()]).toEqual([])
})

test.each([placeholderPath, visualPath])('%s drops its unscoped style rules and disarms what acts on the document', async (_, copyOf) => {
  const root = fixture('<style>@scope { p { color: green } } p { color: red }</style><link rel="stylesheet" href="/page.css"><base href="https://example.com/" target="side"><meta http-equiv="refresh" content="0"><meta name="referrer" content="no-referrer"><script type="text/plain">window.ran = true</script><p>text</p>')
  const copy = await copyOf(root)
  expect(Array.from(copy.querySelectorAll('style'), style => style.textContent)).toEqual([expect.not.stringContaining('red')])
  expect(copy.querySelector('link')?.getAttributeNames()).toEqual([])
  expect(copy.querySelector('base')?.getAttributeNames()).toEqual([])
  expect(Array.from(copy.querySelectorAll('meta'), meta => meta.getAttributeNames())).toEqual([['content'], ['content']])
  expect(Array.from(copy.querySelectorAll('script'), script => script.textContent)).toEqual([''])
})

test.each(['<iframe></iframe>', '<object></object>', '<embed>', '<audio></audio>', '<my-card></my-card>', '<div is="my-div"></div>'])('a copy of both bindings refuses %s', html => {
  const root = fixture(`<p>text</p>${html}`)
  expect(createVisualCopy(root).refused).toBe('unsupported-content')
  expect(unsupportedSnapshot(root)).toBe('unsupported-content')
})

test.each(['body', 'frameset'])('a copy of both bindings refuses a %s, whose handler attributes are its window\'s', name => {
  const root = fixture('<p>text</p>')
  root.append(document.createElement(name))
  expect(createVisualCopy(root).refused).toBe('unsupported-content')
  expect(unsupportedSnapshot(root)).toBe('unsupported-content')
})

test('a copy of both bindings refuses an element with an open shadow tree', () => {
  const root = fixture('<p>text</p><div></div>')
  root.lastElementChild?.attachShadow({ mode: 'open' })
  expect(createVisualCopy(root).refused).toBe('unsupported-content')
  expect(unsupportedSnapshot(root)).toBe('unsupported-content')
})

async function everyCopyRefuses(root: HTMLElement) {
  root.getBoundingClientRect = () => DOMRect.fromRect({ x: 0, y: 0, width: 320, height: 180 })
  expect(createVisualCopy(root).refused).toBe('unsupported-content')
  expect(createVisualCopy(root, { replace: () => undefined }).refused).toBe('unsupported-content')
  expect(unsupportedSnapshot(root)).toBe('unsupported-content')
  await expect(buildElementCopy(root)).rejects.toMatchObject({ code: 'unsupported-content' })
}

test.each(['onabort', 'onerror', 'onresize', 'onscroll', 'onunload'])('every copy refuses an svg whose %s attribute sets the window\'s handler', async name => {
  await everyCopyRefuses(fixture(`<p>text</p><svg><g><svg ${name}="void 0"></svg></g></svg>`))
})

test('every copy refuses a closed shadow tree made clonable, and copies a host whose closed tree is not', async () => {
  const root = fixture('<p>text</p><div><b>light</b></div>')
  root.lastElementChild?.attachShadow({ mode: 'closed', clonable: true })
  await everyCopyRefuses(root)
  const unseen = fixture('<div><b>light</b></div>')
  unseen.firstElementChild?.attachShadow({ mode: 'closed' })
  expect(copyNode(unseen).querySelector('b')?.textContent).toBe('light')
})

test('a copy of both bindings refuses a customized built-in made without an is attribute', () => {
  class Fancy extends HTMLParagraphElement {}
  customElements.define('fancy-paragraph', Fancy, { extends: 'p' })
  const root = fixture('')
  root.append(document.createElement('p', { is: 'fancy-paragraph' }))
  expect(root.querySelector('[is]')).toBeNull()
  expect(createVisualCopy(root).refused).toBe('unsupported-content')
  expect(unsupportedSnapshot(root)).toBe('unsupported-content')
})

interface CopiedMotion { currentTime: number | null, playState: string }

test('attached() puts each copied element at its own original\'s animation pose when replace left a subtree out', () => {
  const root = fixture('<aside><b></b></aside><p></p>')
  const animate = (element: Element | null, currentTime: number) => {
    if (!element) throw new Error('fixture element missing')
    Object.defineProperty(element, 'getAnimations', { value: () => [{ animationName: 'pulse', playState: 'paused', currentTime }] })
  }
  animate(root.querySelector('b'), 100)
  animate(root.querySelector('p'), 700)
  const copy = createVisualCopy(root, { replace: original => (original.localName === 'aside' ? null : undefined) })
  if (copy.refused !== undefined) throw new Error(`the visual copy refused: ${copy.refused}`)
  const copied: CopiedMotion = { currentTime: 0, playState: 'running' }
  Object.defineProperty(copy.node.querySelector('p'), 'getAnimations', {
    value: () => [{ animationName: 'pulse', get playState() { return copied.playState }, get currentTime() { return copied.currentTime }, set currentTime(next: number | null) { copied.currentTime = next }, pause() { copied.playState = 'paused' } }],
  })
  document.body.append(copy.node)
  copy.attached()
  expect(copied.currentTime).toBe(700)
})

test('a visual copy is inert', () => {
  expect(copyNode(fixture('<button>Send</button>')).inert).toBe(true)
})
