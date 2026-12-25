// select-picker — what a relayed press or a key on a `<select>` does, on both bindings
// (decisions.md #139).
//
// Each case loads one layout (selectCard.tsx) in one binding and one capture
// engine, and presses the front card's select once, by mouse or by emulated
// touch. The select's own mousedown must be untrusted, which shows the relay
// delivered the press. Its value must stay, no `change` may fire, and the
// covered card's select must hear nothing. The picker must open, which the
// probe reads from `:open`, with the select standing where the scene draws it.
//
// The key cases open the picker by the space bar instead, after a press has
// focused the select, and after Tab has focused it with no press.
//
// Chrome on Linux moves an open picker with its select, and closes it when the
// select goes off screen. So the select must still stand there, with the picker
// open, after the card is captured and drawn again, and must leave once the
// picker closes. Headless Chrome on macOS closes the picker by itself within a
// frame, so there the probe skips this part and says so. HEADED=1 runs it.
//
// WEBKIT=1 runs the mouse cases with snapDOM in Playwright's WebKit, where a page
// cannot open the picker. There the select has to stand under the mouse before
// the press, so each case hovers first and reads the select's place then. It
// also checks that the card keeps its hover, that the content hears no trusted
// press, and that the select goes back once the mouse leaves it. Two cases move
// the card under a still mouse, one by its vertices and one by its mesh, and the
// picker must open where the card moved to. Two more bring part of the page over
// the select, by moving the mouse and by scrolling, and that part must get the
// click. Headless WebKit closes no picker, so what happens at the close is not
// checked.
//
// FAULT=1 puts the content back as soon as the picker opens. It must fail,
// and only a run that checks the open picker can see it. With WEBKIT=1 it keeps
// the mouse events from the canvas, and must fail there too.
//
// Limits: emulated touch, and WebKit is not the Safari app. The probe does not see the picker's own window.
// ONLY=<regular expression> picks cases by name. WEBKIT=1 runs WebKit instead of Chrome, after
// npx playwright-core install webkit.
import path from 'node:path'
import { webkit } from 'playwright-core'
import { createServer } from 'vite'
import { launchChrome, requireChrome } from '../findChrome.mjs'
import { sourcePatchPlugin } from '../sourcePatches.mjs'
import { WEBGPU_CHROME_ARGS } from '../webgpuChrome.mjs'
import { sourcePatches } from './sourcePatches.mjs'

const REPO = path.resolve(import.meta.dirname, '..', '..')
const FAULT = process.env.FAULT === '1'
const ONLY = new RegExp(process.env.ONLY ?? '')
const PLACE_TOLERANCE_PX = 2
const FRAMES_WHILE_OPEN = 20
const HEADED = process.env.HEADED === '1'
const WEBKIT = process.env.WEBKIT === '1'
const KEEPS_PICKER = HEADED || process.platform !== 'darwin'
const SOURCE = path.join(REPO, 'packages')

const chromeCases = ['gpu', 'three'].flatMap(binding =>
  ['overlap', 'bent'].flatMap(layout =>
    ['html-in-canvas', 'snapdom'].flatMap(engine =>
      ['mouse', 'tap', 'key-after-press', 'key-after-tab'].map(input => ({ binding, layout, engine, input, name: `${binding} ${layout} ${engine} ${input}` })))))
const webkitCases = ['gpu', 'three'].flatMap(binding =>
  ['overlap', 'bent', 'moved', ...(binding === 'three' ? ['carried'] : []), 'covered', 'scrolled'].map(layout => ({ binding, layout, name: `webkit ${binding} ${layout}` })))
const cases = (WEBKIT ? webkitCases : chromeCases).filter(({ name }) => ONLY.test(name))
if (cases.length === 0) throw new Error(`select-picker: ONLY=${process.env.ONLY} matches no case`)

const server = await createServer({
  root: import.meta.dirname,
  configFile: false,
  logLevel: 'warn',
  esbuild: { jsx: 'automatic' },
  resolve: {
    alias: {
      '@munari/core': path.join(SOURCE, 'core/src/index.ts'),
      '@petepetrash/munari/snapdom': path.join(SOURCE, 'react/src/snapdom.ts'),
      '@petepetrash/munari/gpu': path.join(SOURCE, 'react/src/gpu.ts'),
      '@petepetrash/munari': path.join(SOURCE, 'react/src/index.ts'),
    },
  },
  // Vite scans no linked package, and one it finds late reloads the page mid-case.
  optimizeDeps: { include: ['react', 'react-dom', 'react-dom/client', 'react/jsx-dev-runtime', '@react-three/fiber', 'three', 'three/tsl', 'three/webgpu', '@zumer/snapdom'] },
  server: { host: '127.0.0.1', port: 0, fs: { allow: [REPO] } },
  plugins: FAULT ? [sourcePatchPlugin('select-picker', sourcePatches)] : [],
})
await server.listen()
const browser = WEBKIT
  ? await webkit.launch({ headless: !HEADED })
  : await launchChrome({
    executablePath: requireChrome(),
    headless: !HEADED,
    args: [...WEBGPU_CHROME_ARGS, '--enable-features=CanvasDrawElement', '--ignore-gpu-blocklist', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding'],
  })

const drawFrames = (page, count) => page.evaluate(count => new Promise((resolve) => {
  const step = left => (left === 0 ? resolve() : requestAnimationFrame(() => step(left - 1)))
  step(count)
}), count)
const read = (page, card) => page.evaluate(card => window.selectPicker.read(card), card)

/** Opens the picker by one press, and reads where the select stood at the call. */
async function openByPress(page, input, press, expect) {
  if (input === 'tap') await page.touchscreen.tap(press.x, press.y)
  else await page.mouse.click(press.x, press.y)
  await drawFrames(page, 2)
  const pressed = await read(page, 'front')
  const downs = pressed.heard.filter(({ type }) => type === 'mousedown')
  expect(downs.length === 1 && !downs[0].isTrusted, `the relay delivered no press: ${JSON.stringify(downs)}`)
  return pressed.pickerCalls
}

/** Opens the picker by the space bar, and reads where the select stood once it was open. */
async function openByKey(page, input, press) {
  if (input === 'key-after-press') {
    await page.mouse.click(press.x, press.y)
    await drawFrames(page, FRAMES_WHILE_OPEN)
    if (KEEPS_PICKER) await page.keyboard.press('Escape')
    await drawFrames(page, FRAMES_WHILE_OPEN)
  } else await page.keyboard.press('Tab')
  const { pickersSeen: earlier } = await read(page, 'front')
  await page.keyboard.press('Space')
  await drawFrames(page, FRAMES_WHILE_OPEN)
  return (await read(page, 'front')).pickersSeen.slice(earlier.length)
}

async function problemsOf(page, { binding, layout, engine, input }) {
  const problems = []
  const expect = (holds, message) => { if (!holds) problems.push(message) }
  page.on('pageerror', error => problems.push(String(error)))
  await page.setViewport({ width: 800, height: 500, deviceScaleFactor: 2, hasTouch: input === 'tap' })
  const file = binding === 'gpu' ? 'index.html' : 'three.html'
  await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/${file}?layout=${layout}&engine=${engine}`)
  await page.waitForFunction(() => window.selectPicker?.isReady(), { timeout: 30_000 })
  await drawFrames(page, FRAMES_WHILE_OPEN)

  const drawn = await page.evaluate(() => window.selectPicker.drawnAt())
  const isAtDrawnPlace = ({ x, y }) => Math.hypot(x - drawn.x, y - drawn.y) <= PLACE_TOLERANCE_PX
  const press = { x: drawn.x + 30, y: drawn.y + 4 }
  const pickers = input.startsWith('key') ? await openByKey(page, input, press) : await openByPress(page, input, press, expect)
  const opened = await read(page, 'front')
  expect(opened.value === 'one' && !opened.heard.some(({ type }) => type === 'change'), `opening the picker changed the value to ${opened.value}`)
  expect(opened.isFocused, 'the select has no focus')
  const [picker, ...laterPickers] = pickers
  expect(picker?.isOpen, 'no picker opened')
  expect(laterPickers.length === 0, `${laterPickers.length + 1} pickers opened`)
  if (picker) expect(isAtDrawnPlace(picker), `the picker opened at a select standing at ${Math.round(picker.x)}, ${Math.round(picker.y)}, drawn at ${drawn.x}, ${drawn.y}`)

  if (KEEPS_PICKER) {
    await page.evaluate(() => window.selectPicker.restyle())
    await drawFrames(page, FRAMES_WHILE_OPEN)
    const redrawn = await read(page, 'front')
    expect(redrawn.isOpen, 'the picker closed on its own')
    expect(isAtDrawnPlace(redrawn), 'the select left its open picker')
    await page.keyboard.press('Escape')
  }
  await drawFrames(page, FRAMES_WHILE_OPEN)
  const closed = await read(page, 'front')
  expect(!closed.isOpen, 'the picker did not close')
  expect(closed.value === 'one', `closing the picker changed the value to ${closed.value}`)
  expect(!closed.isHeldInPlace, 'the content did not go back once the picker closed')

  if (layout === 'overlap') {
    const covered = await read(page, 'covered')
    expect(covered.heard.length === 0 && covered.value === 'one' && !covered.isOpen, `the covered select took the press: ${JSON.stringify(covered)}`)
  }
  return problems
}

/** Hovers and presses in WebKit, where only the browser's own press opens a picker. */
async function webkitProblemsOf(page, { binding, layout }) {
  const problems = []
  const expect = (holds, message) => { if (!holds) problems.push(message) }
  page.on('pageerror', error => problems.push(String(error)))
  await page.setViewportSize({ width: 800, height: 500 })
  const file = binding === 'gpu' ? 'index.html' : 'three.html'
  const query = { moved: 'layout=bent&slides', covered: 'layout=overlap', scrolled: 'layout=overlap' }[layout] ?? `layout=${layout}`
  await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/${file}?${query}&engine=snapdom`)
  await page.waitForFunction(() => window.selectPicker?.isReady(), undefined, { timeout: 30_000 })
  await drawFrames(page, FRAMES_WHILE_OPEN)

  const isAt = ({ x, y }, place) => Math.hypot(x - place.x, y - place.y) <= PLACE_TOLERANCE_PX
  let drawn = await page.evaluate(() => window.selectPicker.drawnAt())
  const mouse = { x: drawn.x + 30, y: drawn.y + 4 }
  const hover = async () => {
    // The three.js gate arms its canvas at the first move, and the canvas hears the next.
    await page.mouse.move(mouse.x - 1, mouse.y)
    await page.mouse.move(mouse.x, mouse.y)
    await page.waitForFunction(() => window.selectPicker.read('front').isHeldInPlace, undefined, { timeout: 5_000 })
  }
  await hover()
  const hovered = await read(page, 'front')
  expect(isAt(hovered, drawn), `the hovered select stands at ${Math.round(hovered.x)}, ${Math.round(hovered.y)}, drawn at ${drawn.x}, ${drawn.y}`)
  expect(hovered.isHovered, 'the card lost its hover')

  await page.mouse.move(790, 490)
  await drawFrames(page, FRAMES_WHILE_OPEN)
  const left = await read(page, 'front')
  expect(!left.isHeldInPlace && !left.isHovered, 'the select stayed after the mouse left it')

  await hover()
  if (layout === 'covered' || layout === 'scrolled') {
    await page.evaluate(({ isBar, left, top }) => {
      const cover = Object.assign(document.createElement('div'), { id: 'cover', onclick: () => { cover.dataset.clicked = '' } })
      const canvas = document.querySelector('canvas')
      cover.style.cssText = isBar
        ? `position:absolute;left:${left}px;top:${top}px;width:60px;height:40px;z-index:${canvas ? getComputedStyle(canvas).zIndex : 'auto'}`
        : 'height:1500px'
      document.body.append(cover)
    }, { isBar: layout === 'covered', left: mouse.x + 10, top: mouse.y - 20 })
    await drawFrames(page, FRAMES_WHILE_OPEN)
    if (layout === 'covered') await page.mouse.move(mouse.x + 20, mouse.y)
    else await page.mouse.wheel(0, 450)
    await page.waitForFunction(() => !window.selectPicker.read('front').isHeldInPlace, undefined, { timeout: 5_000 })
    await drawFrames(page, FRAMES_WHILE_OPEN)
    await page.mouse.down()
    await page.mouse.up()
    await drawFrames(page, FRAMES_WHILE_OPEN)
    const covered = await read(page, 'front')
    expect(await page.evaluate(() => 'clicked' in document.getElementById('cover').dataset), 'the page over the select heard no click')
    expect(!covered.isOpen && !covered.isHovered && !covered.heard.some(({ type }) => type === 'mousedown'), `the covered select took the mouse: ${JSON.stringify(covered)}`)
    return problems
  }
  if (layout === 'moved' || layout === 'carried') {
    await page.evaluate(() => window.selectPicker.slideTo(30))
    drawn = await page.evaluate(() => window.selectPicker.drawnAt())
    await drawFrames(page, FRAMES_WHILE_OPEN)
  }
  await page.mouse.down()
  await page.mouse.up()
  await drawFrames(page, FRAMES_WHILE_OPEN)
  const pressed = await read(page, 'front')
  const downs = pressed.heard.filter(({ type }) => type === 'mousedown')
  expect(downs.length === 1 && !downs[0].isTrusted, `the content heard other than one relayed press: ${JSON.stringify(downs)}`)
  expect(pressed.isOpen, 'no picker opened')
  expect(isAt(pressed, drawn), `the picker opened at a select standing at ${Math.round(pressed.x)}, ${Math.round(pressed.y)}, drawn at ${drawn.x}, ${drawn.y}`)
  expect(pressed.value === 'one' && !pressed.heard.some(({ type }) => type === 'change'), `opening the picker changed the value to ${pressed.value}`)
  if (layout === 'overlap') {
    const covered = await read(page, 'covered')
    expect(covered.heard.length === 0 && !covered.isOpen, `the covered select took the press: ${JSON.stringify(covered)}`)
  }
  return problems
}

let failed = 0
try {
  for (const testCase of cases) {
    const page = await browser.newPage()
    const problems = await (WEBKIT ? webkitProblemsOf : problemsOf)(page, testCase).catch(error => [String(error)])
    await page.close()
    if (problems.length) failed++
    console.log(`${problems.length ? 'FAIL' : 'pass'}  ${testCase.name}`)
    for (const problem of problems) console.log(`      ${problem}`)
  }
} finally {
  await browser.close()
  await server.close()
}
if (!WEBKIT && !KEEPS_PICKER) console.log('select-picker: headless Chrome on macOS keeps no picker open, so what holds while one is open was not checked')
console.log(`select-picker: ${cases.length - failed} of ${cases.length} cases passed`)
process.exitCode = failed ? 1 : 0
