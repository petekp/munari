import assert from 'node:assert/strict'
import { decodePng } from '../quality/png.mjs'

function watchUploads() {
  const copy = GPUQueue.prototype.copyExternalImageToTexture
  window.formUploads = new Set()
  GPUQueue.prototype.copyExternalImageToTexture = function (source, ...rest) {
    const canvas = source.source
    const result = copy.call(this, source, ...rest)
    if (canvas instanceof HTMLCanvasElement) window.formUploads.add(canvas)
    return result
  }
}

function prepareForm(background) {
  const field = window.originalField = document.querySelector('[data-api-live] #uncontrolled')
  field.style.colorScheme = 'dark'
  if (background) field.style.backgroundColor = background
  const form = field.form
  const top = form.getBoundingClientRect().top
  document.getElementById('slot').style.marginTop = Math.round(top) - top + 'px'
  const { x, y, width, height } = form.getBoundingClientRect()
  const bounds = element => {
    const rect = element.getBoundingClientRect()
    return {
      left: Math.round((rect.left - x) * devicePixelRatio),
      top: Math.round((rect.top - y) * devicePixelRatio),
      right: Math.round((rect.right - x) * devicePixelRatio),
      bottom: Math.round((rect.bottom - y) * devicePixelRatio),
    }
  }
  return {
    clip: { x, y, width, height }, ratio: devicePixelRatio, field: bounds(field),
    radios: [...form.querySelectorAll('input[type=radio]')].map(bounds),
  }
}

function rgba(image, width, height) {
  assert.equal(image.width, width)
  assert.equal(image.height, height)
  return new Uint32Array(image.data.buffer, image.data.byteOffset, width * height)
}

function differences(a, b, { clip, ratio, field, radios }) {
  const width = clip.width * ratio
  const counts = { total: 0, radios: 0, field: 0, aroundField: 0, elsewhere: 0 }
  for (let i = 0; i < a.length; i++) {
    if (a[i] === b[i]) continue
    counts.total++
    const x = i % width, y = Math.floor(i / width)
    const inside = (r, pad = 0) => x >= r.left - pad && x < r.right + pad && y >= r.top - pad && y < r.bottom + pad
    if (radios.some(r => inside(r))) counts.radios++
    else if (inside(field)) counts.field++
    else if (inside(field, 4 * ratio)) counts.aroundField++
    else counts.elsewhere++
  }
  return counts
}

async function checkSearchButton(page, screenshot, returned, box) {
  const hide = await page.addStyleTag({ content: 'input::-webkit-search-cancel-button { opacity: 0 !important }' })
  const hidden = await screenshot()
  await hide.evaluate(style => style.remove())
  const delta = differences(returned, hidden, box)
  assert.ok(delta.field > 0, 'The returned search field has no visible clear button')
  const { field, clip, ratio } = box
  const width = clip.width * ratio
  const xs = [], ys = []
  for (let y = field.top; y < field.bottom; y++) for (let x = field.left; x < field.right; x++) {
    if (hidden[y * width + x] === returned[y * width + x]) continue
    xs.push(x)
    ys.push(y)
  }
  const center = values => (Math.min(...values) + Math.max(...values) + 1) / (2 * ratio)
  const x = clip.x + center(xs), y = clip.y + center(ys)
  for (const presentation of ['page', 'scene']) {
    if (presentation === 'scene') {
      await page.mouse.move(0, 0)
      await page.keyboard.type('another query')
      await page.evaluate(() => window.__stateful.request(true))
      await page.waitForFunction(() => window.__stateful.state.presentation === 'scene' && !window.__stateful.state.isTransitioning)
    }
    const input = await page.evaluate(() => {
      const field = window.originalField
      window.cleared = []
      for (const type of ['pointerdown', 'input', 'search']) field.addEventListener(type, event => {
        window.cleared.push([event.type, event.isTrusted, field.value])
      }, { once: true })
      return { type: field.type, value: field.value, presentation: window.__stateful.state.presentation }
    })
    assert.equal(input.presentation, presentation)
    assert.equal(input.type, 'search')
    assert.ok(input.value.length > 0)
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.up()
    assert.equal(await page.evaluate(() => window.originalField.value), '', 'One move and a click must clear the search field')
    await page.waitForFunction(() => window.cleared.length === 3)
    const result = await page.evaluate(() => ({ events: window.cleared, field: window.readDraft() }))
    assert.deepEqual(result.events, [['pointerdown', true, input.value], ['input', true, ''], ['search', true, '']])
    assert.equal(result.field.same && result.field.focused && !result.field.blurred, true)
    assert.equal(result.field.value, '')
  }
  await page.evaluate(() => window.__stateful.request(false))
  await page.waitForFunction(() => window.__stateful.state.presentation === 'page' && !window.__stateful.state.isTransitioning)
  const cleared = await page.evaluate(() => window.readDraft())
  assert.equal(cleared.same && cleared.focused && !cleared.blurred && cleared.onPage, true)
  assert.equal(cleared.value, '')
  return delta.field
}

async function prepareSearch(page, state, scheme) {
  await page.evaluate(({ state, scheme }) => {
    const field = window.originalField
    field.style.colorScheme = scheme
    if (state === 'hover') field.blur()
    if (state === 'empty') {
      field.style.caretColor = 'transparent'
      field.select()
    }
  }, { state, scheme })
  if (state === 'empty') await page.keyboard.press('Backspace')
  if (state === 'hover') {
    await page.hover('[data-api-live] #uncontrolled')
    assert.equal(await page.evaluate(() => window.originalField.matches(':hover')), true)
  }
  const before = await page.evaluate(() => window.readDraft())
  assert.equal(before.same && before.onPage && !before.inHost, true)
  assert.equal(before.focused, state !== 'hover')
  assert.equal(before.value, state === 'empty' ? '' : 'keep this draft')
  return before
}

async function measure(page, url, engine, scale, background, highlight, prepareDraft, state = 'selected', scheme = 'dark') {
  const search = new URL(url).searchParams.has('search')
  await page.goto(url)
  await page.waitForFunction(() => window.__statefulRenderer?.gl && window.__stateful.state?.presentation === 'page')
  await page.mouse.move(0, 0)
  if (highlight !== 'native') {
    const selector = highlight === 'inherited' ? ':root' : 'input'
    await page.addStyleTag({ content: `${selector}::selection { background-color: #84521d }` })
  }
  const box = await page.evaluate(prepareForm, background)
  assert.equal(box.ratio, scale)
  assert.equal(box.radios.length, 2)
  const draft = await prepareDraft(page)
  const before = state === 'selected' ? draft.before : await prepareSearch(page, state, scheme)
  const { clip } = box
  const width = clip.width * scale, height = clip.height * scale
  const screenshot = async () => {
    const image = decodePng(Buffer.from(await page.screenshot()))
    const left = clip.x * scale, top = clip.y * scale
    assert.ok(Number.isInteger(left) && Number.isInteger(top))
    assert.ok(left >= 0 && top >= 0 && left + width <= image.width && top + height <= image.height)
    const pixels = new Uint32Array(width * height)
    for (let y = 0; y < height; y++) {
      const offset = image.data.byteOffset + ((y + top) * image.width + left) * 4
      pixels.set(new Uint32Array(image.data.buffer, offset, width), y * width)
    }
    return pixels
  }
  const reference = await screenshot()
  const repeat = await screenshot()
  await page.evaluate(() => {
    window.formUploads.clear()
    window.__stateful.request(true)
  })
  await page.waitForFunction(() => window.__stateful.state.presentation === 'scene' && !window.__stateful.state.isTransitioning)
  const scene = await screenshot()
  const lifted = await page.evaluate(({ width, height }) => {
    const sources = [...window.formUploads].filter(c => c.width === width && c.height === height)
    if (sources.length !== 1) throw new Error(`Expected one form upload source, found ${sources.length}`)
    return { field: window.readDraft(), type: window.originalField.type, engine: window.__stateful.state.engine, image: sources[0].toDataURL() }
  }, { width, height })
  assert.equal(lifted.engine, engine)
  assert.equal(lifted.type, search ? 'search' : 'text')
  assert.deepEqual(lifted.field, { ...before, onPage: false, inHost: true })
  const source = rgba(decodePng(Buffer.from(lifted.image.split(',')[1], 'base64')), width, height)
  await page.evaluate(() => window.__stateful.request(false))
  await page.waitForFunction(() => window.__stateful.state.presentation === 'page' && !window.__stateful.state.isTransitioning)
  const returned = await screenshot()
  assert.deepEqual(await page.evaluate(() => window.readDraft()), before)
  const delta = {
    pageRepeat: differences(reference, repeat, box),
    pageToCapture: differences(reference, source, box),
    captureToScene: differences(source, scene, box),
    pageToScene: differences(reference, scene, box),
    returnToPage: differences(reference, returned, box),
  }
  const buttonPixels = search && state === 'selected' ? await checkSearchButton(page, screenshot, returned, box) : undefined
  assert.deepEqual(await page.evaluate(() => window.__stateful.errors), [])
  return { engine, scale, search, state, scheme, background: background || 'native', highlight, buttonPixels, delta, failed: Object.values(delta).some(d => d.total > 0) }
}

export async function checkControlPixels(page, url, engine, scale, prepareDraft) {
  await page.evaluateOnNewDocument(watchUploads)
  await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'dark' }])
  const results = []
  for (const highlight of ['native', 'author', 'inherited']) {
    const backgrounds = highlight === 'inherited' ? [''] : ['', 'black', 'white']
    for (const background of backgrounds) {
      results.push(await measure(page, url, engine, scale, background, highlight, prepareDraft))
    }
  }
  results.push(await measure(page, url + '&search', engine, scale, '', 'native', prepareDraft))
  for (const state of ['hover', 'empty']) {
    for (const scheme of ['light', 'dark']) {
      results.push(await measure(page, url + '&search', engine, scale, '', 'native', prepareDraft, state, scheme))
    }
  }
  return results
}
