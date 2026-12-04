import assert from 'node:assert/strict'
import { mkdtemp, rm, mkdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createHash } from 'node:crypto'
import puppeteer from 'puppeteer-core'
import { build, preview } from 'vite'
import { requireChrome } from '../../findChrome.mjs'
import { WEBGPU_CHROME_ARGS } from '../../webgpuChrome.mjs'
import { decodePng } from '../../quality/png.mjs'

const [staged, output, reference] = process.argv.slice(2)
assert.ok(staged && output, 'Pass a staged package, output directory, and optional reference package')
const cases = [
  { preset: 'opaque', axis: 'x', angle: 47 },
  { preset: 'paper', axis: 'y', angle: 47 },
  { preset: 'metal', axis: 'y', angle: 43, softbox: '' },
  { preset: 'opaque', axis: 'y', angle: 122 },
  { preset: 'opaque', axis: 'x', angle: 47, mirror: '' },
]
const cleanup = []
async function serve(dist) {
  const dir = await mkdtemp(path.join(tmpdir(), 'munari-fold-'))
  cleanup.push(() => rm(dir, { recursive: true, force: true }))
  const opts = {
    root: import.meta.dirname,
    configFile: false,
    logLevel: 'warn',
    esbuild: { jsx: 'automatic' },
    resolve: { alias: { '@petepetrash/munari/gpu': path.resolve(dist, 'gpu.js') } },
    build: { target: 'es2022', outDir: dir, emptyOutDir: true },
  }
  await build(opts)
  const server = await preview({ ...opts, preview: { host: '127.0.0.1', port: 0 } })
  cleanup.push(() => server.close())
  return 'http://127.0.0.1:' + server.httpServer.address().port + '/'
}
async function visit(browser, url, params, run) {
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text())
  })
  try {
    await page.setViewport({ width: 640, height: 480, deviceScaleFactor: 1 })
    await page.goto(url + '?' + new URLSearchParams(params))
    await page.waitForFunction(() => window.foldCheck?.ready())
    await page.evaluate(() => foldCheck.settle())
    const result = await run(page)
    assert.deepEqual(errors, [])
    return result
  } finally {
    await page.close()
  }
}
const hash = (image) => createHash('sha256').update(image.data).digest('hex')
function difference(a, b, box) {
  assert.deepEqual([a.width, a.height], [b.width, b.height])
  let sum = 0,
    max = 0
  for (let y = box.y; y < box.y + box.h; y++)
    for (let x = box.x; x < box.x + box.w; x++)
      for (let c = 0; c < 3; c++) {
        const i = (y * a.width + x) * 4 + c,
          delta = Math.abs(a.data[i] - b.data[i])
        max = Math.max(max, delta)
        sum += delta
      }
  return { mean: sum / (box.w * box.h * 3), max }
}
function pixels(browser, url, params, arm) {
  return visit(browser, url, params, async (page) => {
    async function shot(shape, lamp) {
      await page.evaluate(([s, a, l]) => foldCheck.display(s, a, l), [shape, params.angle, lamp])
      const png = Buffer.from(await page.screenshot({ captureBeyondViewport: false }))
      if (params.preset === 'paper' && shape === 'fold' && lamp === -1)
        await writeFile(path.join(output, arm + '-paper.png'), png)
      return decodePng(png)
    }
    const flat = await shot('flat', -1),
      refs = []
    for (const lamp of [-1, 1])
      refs.push({ lamp, negative: await shot('negative', lamp), positive: await shot('positive', lamp) })
    const reverse = params.angle > 90 ? -1 : 1,
      lights = []
    for (const { lamp, negative, positive } of refs) {
      const folded = await shot('fold', lamp)
      const facets = [-1, 1].map((sign) => {
        const roi = {
          x: 300 + (params.axis === 'y' ? sign * reverse * 42 : 0),
          y: 224 - (params.axis === 'x' ? sign * reverse * 35 : 0),
          w: 40,
          h: 32,
        }
        return {
          sign,
          roi,
          error: difference(folded, sign < 0 ? negative : positive, roi),
          control: difference(negative, positive, roi),
        }
      })
      lights.push({ lamp, facets, rigid: [hash(negative), hash(positive)] })
    }
    const restored = await shot('flat', -1)
    return {
      references: refs.flatMap((r) => [r.negative, r.positive]),
      measurements: {
        params,
        flat: hash(flat),
        lights,
        restored: difference(restored, flat, { x: 0, y: 0, w: flat.width, h: flat.height }),
      },
    }
  })
}
function check(row) {
  for (const { facets } of row.lights) {
    assert.ok(Math.max(...facets.map((f) => f.control.mean)) > 4, 'Rigid references did not distinguish the poses')
    for (const f of facets)
      assert.ok(
        f.error.mean < 1 && f.error.max <= 3,
        'Fold lighting differs from its rigid reference: ' + JSON.stringify({ params: row.params, facet: f }),
      )
  }
  assert.ok(row.restored.max <= 1, 'The finish changed after unfolding')
}
const report = { cases: [], timings: [] }
try {
  await mkdir(output, { recursive: true })
  const candidate = await serve(staged),
    before = reference ? await serve(reference) : null
  const browser = await puppeteer.launch({
    executablePath: requireChrome(),
    headless: true,
    args: [...WEBGPU_CHROME_ARGS, '--enable-features=CanvasDrawElement'],
  })
  cleanup.push(() => browser.close())
  report.browser = await browser.version()
  for (const test of cases) {
    const current = await pixels(browser, candidate, test, 'after')
    const after = current.measurements
    const row = { after }
    report.cases.push(row)
    check(after)
    if (before) {
      const previous = await pixels(browser, before, test, 'before')
      row.original = previous.measurements
      assert.equal(after.flat, row.original.flat, 'Flat pixels changed between packages')
      row.rigidDelta = current.references.map((image, i) =>
        difference(image, previous.references[i], { x: 0, y: 0, w: image.width, h: image.height }),
      )
      for (const delta of row.rigidDelta)
        assert.ok(delta.max <= 1 && delta.mean <= 0.001, 'Rigid reference colors changed: ' + JSON.stringify(delta))
    }
  }
  await visit(browser, candidate, { preset: 'opaque', axis: 'y', angle: 122, frontOnly: '' }, async (page) => {
    await page.evaluate(() => foldCheck.display('fold', 122, -1))
    const rear = decodePng(Buffer.from(await page.screenshot({ captureBeyondViewport: false })))
    const background = rear.data.subarray(0, 4)
    for (const col of [278, 362]) {
      const i = (240 * rear.width + col) * 4
      assert.deepEqual(rear.data.subarray(i, i + 4), background, 'A front-only fold showed its reverse')
    }
  })
  if (before)
    for (let block = 0; block < 3; block++)
      for (const preset of ['opaque', 'paper'])
        for (const shape of ['flat', 'fold']) {
          const pair = {}
          const query = { preset, axis: 'y', angle: 47 }
          if (shape === 'fold') query.startFolded = ''
          for (const arm of block % 2 ? ['after', 'before'] : ['before', 'after']) {
            pair[arm] = await visit(browser, arm === 'before' ? before : candidate, query, (p) =>
              p.evaluate(() => foldCheck.measure()),
            )
          }
          report.timings.push({ block, preset, shape, pair })
        }
} finally {
  await writeFile(path.join(output, 'fold.json'), JSON.stringify(report, null, 2) + '\n')
  for (const close of cleanup.reverse()) await close()
}
