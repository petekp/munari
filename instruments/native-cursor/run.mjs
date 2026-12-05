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
// Two pages run, one per binding: threeMain.tsx and gpuMain.tsx. Neither sets
// a pointer route, so each also shows its binding's default lifts the content.
// Each page then loads with `?covered`, which puts the content in a stacking
// context below a canvas that takes pointer events. There the route must not
// ride, and a click on the button must still reach it through the relay.
// The three.js page also loads with `?content`: pointerEvents="content" with
// nothing that takes the pointer at the centre. There the route must ride.
//
// FAULT=1 sets the button's own cursor to `default` after the route lifts, so
// the applied cursor no longer matches the expected `pointer` and the probe
// must fail.
import { fileURLToPath } from 'node:url'
import path from 'node:path'

import puppeteer from 'puppeteer-core'
import { createServer } from 'vite'
import { WEBGPU_CHROME_ARGS } from '../webgpuChrome.mjs'
import { findChrome } from '../findChrome.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(here, '..', '..')
const instrumentsRoot = path.join(here, '..')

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
    root: instrumentsRoot,
    logLevel: 'warn',
    resolve: {
      alias: {
        '@munari/core': path.join(repoRoot, 'packages', 'core', 'src', 'index.ts'),
        '@petepetrash/munari/advanced': path.join(repoRoot, 'packages', 'react', 'src', 'advanced.ts'),
        '@petepetrash/munari/gpu': path.join(repoRoot, 'packages', 'react', 'src', 'gpu.ts'),
        '@petepetrash/munari': path.join(repoRoot, 'packages', 'react', 'src', 'index.ts'),
      },
    },
    server: { host: '127.0.0.1', port: 0, fs: { allow: [repoRoot] } },
  })
  await server.listen()
  const port = server.config.server.port ?? server.httpServer.address().port

  const pageProblems = []
  const failures = []
  const expect = (cond, message) => {
    if (!cond) failures.push(message)
  }
  const results = []
  let setCursorHash = null

  /** Open one fixture page, lift its content with `lift`, and measure each target. */
  const runStage = async (stage, url, api, lift, targets) => {
    const page = await browser.newPage()
    page.on('pageerror', (err) => pageProblems.push(`${stage}: ${err}`))
    page.on('console', (m) => {
      if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) pageProblems.push(`${stage}: ${m.text()}`)
    })
    await page.goto(`http://127.0.0.1:${port}${url}`, { waitUntil: 'load' })
    await page.waitForFunction((name) => window[name]?.ready === true, { timeout: 15_000 }, api)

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
      if (!at) throw new Error(`${stage}: reference ${id} is missing`)
      await page.mouse.move(at.x, at.y)
      await sleep(SETTLE_MS)
    }

    // ── calibration on page elements ──────────────────────────────────────
    await restAt('ref-pointer')
    const change = await messagesDuringMove(await centerOf('ref-crosshair'))
    if (change.size !== 1 || [...change.values()][0] !== 1)
      throw new Error(`APPARATUS (${stage}): a cursor change on the page sent ${JSON.stringify([...change])} WidgetHost messages, expected one`)
    const [hash] = change.keys()
    if (setCursorHash !== null && hash !== setCursorHash)
      throw new Error(`APPARATUS (${stage}): the SetCursor hash changed from ${setCursorHash} to ${hash}`)
    setCursorHash = hash
    const setCursorCount = (byHash) => byHash.get(hash) ?? 0
    await restAt('ref-pointer')
    const same = setCursorCount(await messagesDuringMove(await centerOf('ref-pointer-b')))
    if (same !== 0) throw new Error(`APPARATUS (${stage}): a move between two pointer-cursor elements sent ${same} SetCursor messages`)

    await lift(page)
    if (fault) await page.evaluate(() => { document.getElementById('btn').style.cursor = 'default' })

    const measure = async (label, id, expectedCursor) => {
      const point = await page.evaluate((name, i) => window[name].rectOf(i), api, id)
      if (!point || !Number.isFinite(point.x)) throw new Error(`${label}: ${id} has no screen point`)
      await restAt(`ref-${expectedCursor}`)
      const fromSame = setCursorCount(await messagesDuringMove(point))
      const seen = await page.evaluate((name, i) => ({
        riding: window[name].riding(),
        hover: window[name].hoverOf(i)?.realHover ?? false,
      }), api, id)
      await restAt('ref-crosshair')
      const fromOther = setCursorCount(await messagesDuringMove(point))
      results.push({ label, expectedCursor, fromSame, fromOther, ...seen })
      expect(seen.riding, `${label}: the native route was not in place`)
      expect(seen.hover, `${label}: the real element never had :hover, so the pointer was not on it`)
      expect(fromOther === 1, `${label}: a move from a crosshair element sent ${fromOther} SetCursor messages, expected one`)
      expect(fromSame === 0, `${label}: a move from a ${expectedCursor} element sent ${fromSame} SetCursor messages, so Chrome applied another cursor`)
    }
    await targets(page, measure)
    await page.close()
  }

  await runStage('three', '/native-cursor/three.html', '__nativeCursorThree', async (page) => {
    await page.evaluate(() => window.__nativeCursorThree.lift())
    await page.waitForFunction(() => window.__nativeCursorThree.presentation === 'scene', { timeout: 15_000 })
    await page.waitForFunction(() => window.__nativeCursorThree.riding(), { timeout: 10_000 })
      .catch(() => failures.push('three: the default pointer route never lifted the content'))
  }, async (page, measure) => {
    await measure('three, button, flat', 'btn', 'pointer')
    await measure('three, input, flat', 'field', 'text')
    await page.evaluate(() => window.__nativeCursorThree.setTilt(true))
    await sleep(300)
    await page.waitForFunction(() => window.__nativeCursorThree.riding(), { timeout: 10_000 })
    await measure('three, button, tilted', 'btn', 'pointer')
  })

  await runStage('gpu', '/native-cursor/index.html', '__nativeCursorGpu', async (page) => {
    await page.evaluate(() => window.__nativeCursorGpu.lift())
    await page.waitForFunction(() => window.__nativeCursorGpu.presentation === 'scene', { timeout: 15_000 })
    await page.waitForFunction(() => window.__nativeCursorGpu.riding(), { timeout: 10_000 })
      .catch(() => failures.push('gpu: the default pointer route never lifted the content'))
  }, async (_page, measure) => {
    await measure('/gpu, button', 'btn', 'pointer')
    await measure('/gpu, input', 'field', 'text')
  })

  /** Lift a page's covered layout; the route must relay, and the button must hear one click. */
  const coveredStage = async (stage, url, api) => {
    const page = await browser.newPage()
    page.on('pageerror', (err) => pageProblems.push(`${stage}: ${err}`))
    await page.goto(`http://127.0.0.1:${port}${url}`, { waitUntil: 'load' })
    await page.waitForFunction((name) => window[name]?.ready === true, { timeout: 15_000 }, api)
    // Read in the page phase: the flat pose presents the button where the page
    // laid it out, while the relayed host's own box sits parked elsewhere.
    const point = await page.evaluate((name) => window[name].rectOf('btn'), api)
    await page.evaluate((name) => window[name].lift(), api)
    await page.waitForFunction((name) => window[name].presentation === 'scene', { timeout: 15_000 }, api)
    await sleep(500)
    await page.mouse.move(point.x, point.y)
    await sleep(SETTLE_MS)
    await page.mouse.click(point.x, point.y)
    await sleep(SETTLE_MS)
    const seen = await page.evaluate((name) => ({ riding: window[name].riding(), clicks: window[name].clicks }), api)
    coveredResults.push({ stage, ...seen })
    expect(!seen.riding, `${stage}: the route lifted content the renderer canvas covers`)
    expect(seen.clicks === 1, `${stage}: the covered button heard ${seen.clicks} clicks, expected 1`)
    await page.close()
  }
  const coveredResults = []
  await coveredStage('three, covered', '/native-cursor/three.html?covered', '__nativeCursorThree')
  await coveredStage('/gpu, covered', '/native-cursor/index.html?covered', '__nativeCursorGpu')

  {
    const page = await browser.newPage()
    page.on('pageerror', (err) => pageProblems.push(`three, content: ${err}`))
    await page.goto(`http://127.0.0.1:${port}/native-cursor/three.html?content`, { waitUntil: 'load' })
    await page.waitForFunction(() => window.__nativeCursorThree?.ready === true, { timeout: 15_000 })
    await page.evaluate(() => window.__nativeCursorThree.lift())
    await page.waitForFunction(() => window.__nativeCursorThree.presentation === 'scene', { timeout: 15_000 })
    const rides = await page.waitForFunction(() => window.__nativeCursorThree.riding(), { timeout: 10_000 }).then(() => true, () => false)
    coveredResults.push({ stage: 'three, content', riding: rides, clicks: '-' })
    expect(rides, 'three, content: the route did not lift content with nothing that takes the pointer at its centre')
    await page.close()
  }

  console.log(`\nnative-cursor probe${fault ? ' (FAULT=1: button cursor forced to default)' : ''} — ${await browser.version()}`)
  console.log(`SetCursor method hash ${setCursorHash}; each page calibrated: a change sends 1 message, a same-cursor move 0`)
  for (const r of results)
    console.log(`  ${r.label.padEnd(22)} expects ${r.expectedCursor.padEnd(8)} from same: ${r.fromSame}  from crosshair: ${r.fromOther}  riding=${r.riding} hover=${r.hover}`)
  for (const r of coveredResults) console.log(`  ${r.stage.padEnd(22)} riding=${r.riding} clicks=${r.clicks}`)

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
