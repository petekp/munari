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
// FAULT=1 puts the content back as soon as the picker opens. It must fail,
// and only a run that checks the open picker can see it.
//
// Limits: emulated touch. The probe does not see the picker's own window.
import path from 'node:path'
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
const KEEPS_PICKER = HEADED || process.platform !== 'darwin'
const SOURCE = path.join(REPO, 'packages')

const cases = ['gpu', 'three'].flatMap(binding =>
  ['overlap', 'bent'].flatMap(layout =>
    ['html-in-canvas', 'snapdom'].flatMap(engine =>
      ['mouse', 'tap', 'key-after-press', 'key-after-tab'].map(input => ({ binding, layout, engine, input, name: `${binding} ${layout} ${engine} ${input}` })))))
  .filter(({ name }) => ONLY.test(name))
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
const browser = await launchChrome({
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

let failed = 0
try {
  for (const testCase of cases) {
    const page = await browser.newPage()
    const problems = await problemsOf(page, testCase).catch(error => [String(error)])
    await page.close()
    if (problems.length) failed++
    console.log(`${problems.length ? 'FAIL' : 'pass'}  ${testCase.name}`)
    for (const problem of problems) console.log(`      ${problem}`)
  }
} finally {
  await browser.close()
  await server.close()
}
if (!KEEPS_PICKER) console.log('select-picker: headless Chrome on macOS keeps no picker open, so what holds while one is open was not checked')
console.log(`select-picker: ${cases.length - failed} of ${cases.length} cases passed`)
process.exitCode = failed ? 1 : 0
