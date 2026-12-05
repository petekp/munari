// native-cursor probe — does Chrome apply the CSS `cursor` of a canvas child
// that the native pointer route lifted but never paints (decisions.md #39)?
//
// No web API reads the pointer's glyph, so the probe reads Chrome's own
// record. The renderer sends the browser one `blink.mojom.WidgetHost` message,
// `SetCursor`, each time the cursor under the pointer changes, and none when
// it stays the same. Measured 4 Dec 2026 on m2, Chrome 159.0.8154.33: moves
// across pointer, pointer, pointer, text, crosshair, crosshair, background sent
// exactly four messages, one per change.
//
// So a move from a page element whose cursor is known onto the lifted child
// reveals the child's applied cursor. From a page element with the same cursor,
// the move must send nothing; from one with a different cursor, it must send
// exactly one. Each run calibrates on page elements first: a change sends one
// message and a same-cursor move sends none. Before each target move, the probe
// also checks that the native route is in place and the real element has :hover.
//
// FAULT=1 sets the button's own cursor to `default` after the route lifts, so
// the applied cursor no longer matches the expected `pointer` and the probe
// must fail. The page fixture is the native-pointer gate's (../native-pointer).
import { fileURLToPath } from 'node:url'
import path from 'node:path'

import puppeteer from 'puppeteer-core'
import { createServer } from 'vite'
import { WEBGPU_CHROME_ARGS } from '../webgpuChrome.mjs'
import { findChrome } from '../findChrome.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(here, '..', '..')
const fixtureRoot = path.join(here, '..', 'native-pointer')

const chromePath = findChrome()
const strict = process.env.STRICT_CAPABILITY === '1'
const fault = process.env.FAULT === '1'
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
// Long enough for a move's hit test, the cursor update and its message to land.
const SETTLE_MS = 200
const WIDGET_HOST = 'blink.mojom.WidgetHost'

function skip(reason) {
  const msg = `native-cursor probe SKIPPED: ${reason}`
  console.warn(process.env.GITHUB_ACTIONS ? `::warning::${msg}` : msg)
  process.exit(strict ? 1 : 0)
}

if (!chromePath) skip('no Chrome executable found (set CHROME_PATH)')

let browser
let server
const deadline = setTimeout(() => {
  console.error('native-cursor probe: hard 120s deadline hit')
  browser?.process()?.kill('SIGKILL')
  process.exit(1)
}, 120_000)

const REFERENCES = [
  { id: 'ref-pointer', cursor: 'pointer' },
  { id: 'ref-pointer-b', cursor: 'pointer' },
  { id: 'ref-text', cursor: 'text' },
  { id: 'ref-crosshair', cursor: 'crosshair' },
]

try {
  browser = await puppeteer.launch({
    executablePath: chromePath,
    headless: process.env.HEADED === '1' ? false : true,
    args: [
      ...WEBGPU_CHROME_ARGS,
      '--enable-features=CanvasDrawElement',
      '--ignore-gpu-blocklist',
      '--enable-unsafe-swiftshader',
      '--disable-backgrounding-occluded-windows',
      '--disable-renderer-backgrounding',
      ...(process.env.CI ? ['--no-sandbox'] : []),
    ],
  })
  const cap = await browser.newPage()
  const capable = await cap.evaluate(
    () => 'drawElementImage' in document.createElement('canvas').getContext('2d'),
  )
  await cap.close()
  if (!capable) {
    await browser.close()
    browser = null
    skip(`Chrome at ${chromePath} has no drawElementImage`)
  }

  server = await createServer({
    configFile: false,
    root: fixtureRoot,
    logLevel: 'warn',
    resolve: {
      alias: {
        '@munari/core': path.join(repoRoot, 'packages', 'core', 'src', 'index.ts'),
        '@petepetrash/munari/advanced': path.join(repoRoot, 'packages', 'react', 'src', 'advanced.ts'),
        '@petepetrash/munari': path.join(repoRoot, 'packages', 'react', 'src', 'index.ts'),
      },
    },
    server: { host: '127.0.0.1', port: 0, fs: { allow: [repoRoot, fixtureRoot] } },
  })
  await server.listen()
  const port = server.config.server.port ?? server.httpServer.address().port

  const page = await browser.newPage()
  const pageProblems = []
  page.on('pageerror', (err) => pageProblems.push(String(err)))
  page.on('console', (m) => {
    if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) pageProblems.push(m.text())
  })
  await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'load' })
  await page.waitForFunction(() => window.__nativePointer?.ready === true, { timeout: 15_000 })

  await page.evaluate((refs) => {
    refs.forEach(({ id, cursor }, i) => {
      const el = document.createElement('div')
      el.id = id
      Object.assign(el.style, {
        position: 'fixed', top: '12px', right: `${12 + i * 72}px`, width: '60px', height: '40px',
        zIndex: '2147483647', background: '#30363d', cursor,
      })
      document.body.append(el)
    })
  }, REFERENCES)

  const centerOf = (id) => page.evaluate((i) => {
    const r = document.getElementById(i)?.getBoundingClientRect()
    return r ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null
  }, id)
  const targetPoint = (id) => page.evaluate((i) => window.__nativePointer.rectOf(i), id)

  /** WidgetHost messages the browser received while the pointer moved to `point`, by method hash. */
  const messagesDuringMove = async (point) => {
    await page.tracing.start({ categories: ['mojom', 'disabled-by-default-mojom'] })
    await page.mouse.move(point.x, point.y)
    await sleep(SETTLE_MS)
    const trace = JSON.parse(Buffer.from(await page.tracing.stop()).toString()).traceEvents
    const byHash = new Map()
    for (const e of trace) {
      const info = e.args?.chrome_mojo_event_info
      if (e.name !== 'Receive mojo message' || info?.mojo_interface_tag !== WIDGET_HOST) continue
      byHash.set(info.ipc_hash, (byHash.get(info.ipc_hash) ?? 0) + 1)
    }
    return byHash
  }
  const restAt = async (id) => {
    const at = await centerOf(id)
    if (!at) throw new Error(`reference ${id} is missing`)
    await page.mouse.move(at.x, at.y)
    await sleep(SETTLE_MS)
  }

  const failures = []
  const expect = (cond, message) => {
    if (!cond) failures.push(message)
  }

  // ── calibration on page elements ────────────────────────────────────────
  await restAt('ref-pointer')
  const change = await messagesDuringMove(await centerOf('ref-crosshair'))
  if (change.size !== 1 || [...change.values()][0] !== 1)
    throw new Error(`APPARATUS: a cursor change on the page sent ${JSON.stringify([...change])} WidgetHost messages, expected one`)
  const [setCursorHash] = change.keys()
  const setCursorCount = (byHash) => byHash.get(setCursorHash) ?? 0
  await restAt('ref-pointer')
  const same = setCursorCount(await messagesDuringMove(await centerOf('ref-pointer-b')))
  if (same !== 0) throw new Error(`APPARATUS: a move between two pointer-cursor elements sent ${same} SetCursor messages`)

  // ── lift the content on the native route ────────────────────────────────
  await page.evaluate(() => window.__nativePointer.setRenderIn('scene'))
  await page.waitForFunction(
    () => window.__nativePointer.state.presentation === 'scene' && !window.__nativePointer.state.isTransitioning,
    { timeout: 15_000 },
  )
  await page.evaluate(() => window.__nativePointer.setRoute('auto'))
  await page.waitForFunction(() => window.__nativePointer.riding(), { timeout: 10_000 })
  if (fault) await page.evaluate(() => { document.getElementById('btn').style.cursor = 'default' })

  const results = []
  const measure = async (label, id, expectedCursor) => {
    const point = await targetPoint(id)
    if (!point || !Number.isFinite(point.x)) throw new Error(`${label}: ${id} has no screen point`)
    await restAt(`ref-${expectedCursor}`)
    const fromSame = setCursorCount(await messagesDuringMove(point))
    const seen = await page.evaluate((i) => ({
      riding: window.__nativePointer.riding(),
      hover: window.__nativePointer.hoverOf(i)?.realHover ?? false,
    }), id)
    await restAt('ref-crosshair')
    const fromOther = setCursorCount(await messagesDuringMove(point))
    results.push({ label, expectedCursor, fromSame, fromOther, ...seen })
    expect(seen.riding, `${label}: the native route was not in place`)
    expect(seen.hover, `${label}: the real element never had :hover, so the pointer was not on it`)
    expect(fromOther === 1, `${label}: a move from a crosshair element sent ${fromOther} SetCursor messages, expected one`)
    expect(fromSame === 0, `${label}: a move from a ${expectedCursor} element sent ${fromSame} SetCursor messages, so Chrome applied another cursor`)
  }

  await measure('button, flat', 'btn', 'pointer')
  await measure('input, flat', 'field', 'text')
  await page.evaluate(() => window.__nativePointer.setTilt(true))
  await sleep(300)
  await page.waitForFunction(() => window.__nativePointer.riding(), { timeout: 10_000 })
  await measure('button, tilted', 'btn', 'pointer')

  console.log(`\nnative-cursor probe${fault ? ' (FAULT=1: button cursor forced to default)' : ''} — ${await browser.version()}`)
  console.log(`SetCursor method hash ${setCursorHash}; page change 1 message, page same-cursor move ${same}`)
  for (const r of results)
    console.log(`  ${r.label.padEnd(16)} expects ${r.expectedCursor.padEnd(8)} from same: ${r.fromSame}  from crosshair: ${r.fromOther}  riding=${r.riding} hover=${r.hover}`)

  if (pageProblems.length) {
    console.error('\npage errors during the run:')
    for (const p of pageProblems) console.error(`  ${p}`)
    throw new Error('native-cursor probe failed; see the recorded errors above')
  }
  if (failures.length) {
    console.error('\nnative-cursor probe FAILED:')
    for (const f of failures) console.error(`  ${f}`)
    throw new Error('native-cursor probe failed; see the recorded errors above')
  }
  console.log('\nnative-cursor probe PASSED: Chrome applies the lifted child\'s CSS cursor')
} finally {
  clearTimeout(deadline)
  await browser?.close()
  await server?.close()
}
