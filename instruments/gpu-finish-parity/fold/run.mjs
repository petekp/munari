import assert from 'node:assert/strict'
import { mkdtemp, rm, mkdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { build, preview } from 'vite'
import { launchChrome, requireChrome } from '../../findChrome.mjs'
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
  { preset: 'opaque', axis: 'y', angle: 47, segments: '12x8', near: '' },
  { preset: 'glass', axis: 'y', angle: 47, segments: '12x8' },
  { page: 'three', preset: 'opaque', axis: 'y', angle: 47, segments: '12x8', near: '' },
  { page: 'three', preset: 'opaque', axis: 'x', angle: 47, segments: '2x2' },
  { page: 'three', preset: 'paper', axis: 'x', angle: 47, segments: '2x2' },
  { page: 'three', preset: 'glass', axis: 'y', angle: 47, segments: '12x8' },
  { page: 'three', preset: 'opaque', axis: 'y', angle: 20, segments: '12x8', near: '', matchDom: '' },
]
const curls = [
  { preset: 'gloss', angle: 120, segments: '12x2' },
  { preset: 'satin-glass', angle: 120, segments: '12x2' },
  { page: 'three', preset: 'gloss', angle: 120, segments: '12x2' },
  { page: 'three', preset: 'satin-glass', angle: 120, segments: '12x2' },
  { page: 'three', preset: 'gloss', angle: 120, segments: '12x2', matchDom: '' },
]
// First in the browser, so no page before them has built their pipelines.
// `mountedAs` bends the card from the first frame that draws it, or mounts it bent.
const firstBends = [
  { page: 'three', preset: 'gloss', segments: '12x2' },
  { page: 'three', preset: 'gloss', segments: '12x2', matchDom: '' },
  { page: 'three', preset: 'glass', segments: '12x2' },
  { page: 'three', preset: 'metal', segments: '12x2' },
  { page: 'three', preset: 'paper', segments: '12x2' },
  { page: 'three', preset: 'gloss', segments: '12x2', frontOnly: '' },
  { page: 'three', preset: 'gloss', segments: '12x2', mountedAs: 'bending' },
  { page: 'three', preset: 'gloss', segments: '12x2', matchDom: '', mountedAs: 'bending' },
  { page: 'three', preset: 'glass', segments: '12x2', mountedAs: 'bent' },
  { page: 'three', preset: 'gloss', segments: '12x2', matchDom: '', mountedAs: 'bent' },
]
// Points of the sheet, px right of its centre: beside a vertex, where a flat
// triangle is furthest from the curl's own direction, and a quarter cell in.
const CURL_POINTS = [-97.5, -68.75, -22.5, 2.5, 31.25, 77.5, 106.25]
const CURL_LAMPS = [-0.6, 0, 0.6]
// Measured at most 7 on both renderers, at the highlight's brightest point,
// where 12 flat cells stand off the curl. The build before blended directions
// measured 70 to 139 on gloss (m2, 2026-12-26).
const CURL_LIMIT = 10
// Measured at most 2.6. One direction per triangle measured 98 to 101 on
// /gpu's gloss (m2, 2026-12-26).
const STEP_LIMIT = 3
const CAMERA_DISTANCE = 240 / Math.tan((21 * Math.PI) / 180)
const grains = [
  { preset: 'metal', turn: 30 },
  { preset: 'metal', turn: 90 },
  { preset: 'paper', turn: 30 },
  { page: 'three', preset: 'metal', turn: 30 },
  { page: 'three', preset: 'metal', turn: 90 },
  { page: 'three', preset: 'paper', turn: 30 },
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
    resolve: {
      alias: [
        { find: '@petepetrash/munari/gpu', replacement: path.resolve(dist, 'gpu.js') },
        { find: /^@petepetrash\/munari$/, replacement: path.resolve(dist, 'index.js') },
      ],
      dedupe: ['react', 'react-dom', 'three', '@react-three/fiber'],
    },
    build: {
      target: 'es2022',
      outDir: dir,
      emptyOutDir: true,
      rollupOptions: { input: ['index.html', 'three.html'].map((page) => path.join(import.meta.dirname, page)) },
    },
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
    await page.goto(url + (params.page === 'three' ? 'three.html' : '') + '?' + new URLSearchParams(params))
    await page.waitForFunction(() => window.foldCheck?.ready())
    await page.evaluate(() => window.foldCheck.settle())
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
async function shoot(page, angle, shape, lamp, along = 0) {
  await page.evaluate(([s, a, l, at]) => window.foldCheck.display(s, a, l, at), [shape, angle, lamp, along])
  return Buffer.from(await page.screenshot({ captureBeyondViewport: false }))
}
/** The flat sheets come from a page whose mesh the scene places, since a mesh matched to the page cannot be turned. */
function turned(browser, url, { matchDom: _, ...params }, run) {
  return visit(browser, url, params, (page) => run(async (...at) => decodePng(await shoot(page, params.angle, ...at))))
}
async function pixels(browser, url, params, arm) {
  const refs = await turned(browser, url, params, async (shot) => {
    const rows = []
    for (const lamp of [-1, 1])
      rows.push({
        lamp,
        negative: await shot('negative', lamp),
        positive: await shot('positive', lamp),
        // Clear glass looks alike turned either way, so its control is the unfolded sheet.
        unfolded: params.preset === 'glass' ? await shot('flat', lamp) : null,
      })
    return rows
  })
  return visit(browser, url, params, async (page) => {
    const flat = decodePng(await shoot(page, params.angle, 'flat', -1))
    const reverse = params.angle > 90 ? -1 : 1,
      lights = []
    for (const { lamp, negative, positive, unfolded } of refs) {
      const png = await shoot(page, params.angle, 'fold', lamp)
      if (params.preset === 'paper' && lamp === -1) await writeFile(path.join(output, arm + '-paper.png'), png)
      const folded = decodePng(png)
      const facets = [-1, 1].map((sign) => {
        // `near` reads the cells beside the crease, 4 px from it.
        const across = 'near' in params ? 24 : 42
        const roi = {
          x: 300 + (params.axis === 'y' ? sign * reverse * across : 0),
          y: 224 - (params.axis === 'x' ? sign * reverse * 35 : 0),
          w: 40,
          h: 32,
        }
        return {
          sign,
          roi,
          error: difference(folded, sign < 0 ? negative : positive, roi),
          control: difference(negative, unfolded ?? positive, roi),
        }
      })
      lights.push({ lamp, facets, rigid: [hash(negative), hash(positive)] })
    }
    const restored = decodePng(await shoot(page, params.angle, 'flat', -1))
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
/** Where a point `along` the sheet, px right of its centre, lands on screen once curled. */
function screenX(along, radius) {
  const depth = radius * (1 - Math.cos(along / radius))
  return 320 + (radius * Math.sin(along / radius) * CAMERA_DISTANCE) / (CAMERA_DISTANCE + depth)
}
function cellEdges({ segments }, radius) {
  const columns = Number(segments.split('x')[0])
  return Array.from({ length: columns - 1 }, (_, i) => screenX(-150 + ((i + 1) * 300) / columns, radius))
}
/** The largest jump in light between neighbouring columns at a cell edge, beyond the slope on either side of it. */
function largestStep(image, edges) {
  const light = (x) => {
    let sum = 0
    for (let y = 210; y < 270; y++) for (let c = 0; c < 3; c++) sum += image.data[(y * image.width + x) * 4 + c]
    return sum / 180
  }
  const jumps = edges.flatMap((edge) =>
    [-1, 0, 1].map((side) => {
      const x = Math.floor(edge) + side
      const [before, across, after] = [light(x) - light(x - 1), light(x + 1) - light(x), light(x + 2) - light(x + 1)]
      return Math.max(0, Math.abs(across - (before + after) / 2) - Math.abs(before - after) / 2)
    }),
  )
  return Math.max(...jumps)
}
/** The curl's light at each point against a flat sheet laid there, in a patch 3 px wide. */
async function curl(browser, url, params, arm) {
  const tangents = await turned(browser, url, params, async (shot) => {
    const rows = []
    for (const lamp of CURL_LAMPS) for (const along of CURL_POINTS) rows.push({ lamp, along, flat: await shot('tangent', lamp, along) })
    return rows
  })
  return visit(browser, url, params, async (page) => {
    const radius = 300 / ((params.angle * Math.PI) / 180)
    const points = []
    const steps = []
    for (const lamp of CURL_LAMPS) {
      const png = await shoot(page, params.angle, 'curl', lamp)
      const name = ['curl', arm, params.page ?? 'gpu', params.preset, 'matchDom' in params ? 'page' : 'free', lamp].join('-')
      await writeFile(path.join(output, name + '.png'), png)
      const curled = decodePng(png)
      steps.push({ lamp, step: largestStep(curled, cellEdges(params, radius)) })
      for (const { along, flat } of tangents.filter((t) => t.lamp === lamp)) {
        const roi = { x: Math.round(screenX(along, radius)) - 1, y: 210, w: 3, h: 60 }
        points.push({ lamp, along, error: difference(curled, flat, roi), light: difference(flat, { ...flat, data: Buffer.alloc(flat.data.length) }, roi).mean })
      }
    }
    return { params, points, steps }
  })
}
/** The frames of a card's first bend that were lit as if it were flat, and how far off the last of them was. */
async function firstBend(browser, url, params) {
  const frames = await visit(browser, url, params, (page) => page.evaluate(() => window.foldCheck.firstBend()))
  const litFlat = frames.filter((frame) => frame.off > 1)
  const last = frames.findLastIndex((frame) => frame.off > 1)
  return {
    params,
    litFlat: litFlat.length,
    ms: last === -1 ? 0 : (frames[last + 1] ?? frames[last]).ms,
    jump: last === -1 ? 0 : frames[last].off,
    empty: frames.filter((frame) => frame.empty > 0).length,
    frames: frames.map((frame) => frame.off),
  }
}
function checkFirstBend({ params, empty, litFlat, jump }) {
  assert.equal(empty, 0, 'The card went missing during its first bend: ' + JSON.stringify(params))
  assert.equal(litFlat, 0, 'The card was lit as flat during its first bend: ' + JSON.stringify({ params, litFlat, jump }))
}
function checkSteps({ params, steps }) {
  const worst = steps.reduce((a, b) => (b.step > a.step ? b : a))
  assert.ok(worst.step < STEP_LIMIT, 'The light steps at the edge of a triangle: ' + JSON.stringify({ params, worst }))
}
function checkCurl({ params, points }) {
  const lights = points.map((p) => p.light)
  assert.ok(Math.max(...lights) - Math.min(...lights) > 20, 'The highlight did not cross the points: ' + JSON.stringify({ params, lights }))
  const worst = points.reduce((a, b) => (b.error.mean > a.error.mean ? b : a))
  assert.ok(worst.error.mean < CURL_LIMIT, 'The curl is not lit like its tangent: ' + JSON.stringify({ params, worst }))
}
/** A flat sheet whose grain has an angle, against the same sheet without one turned by that angle. */
async function grain(browser, url, { turn, ...params }) {
  const shot = (query, shape) => visit(browser, url, { ...params, ...query }, async (page) => {
    await page.evaluate(([s, a]) => window.foldCheck.display(s, a, 0.3), [shape, turn])
    return decodePng(Buffer.from(await page.screenshot({ captureBeyondViewport: false })))
  })
  const angled = await shot({ grain: turn }, 'flat')
  const roi = { x: 280, y: 200, w: 80, h: 80 }
  return { params: { ...params, turn }, error: difference(angled, await shot({}, 'turned'), roi), control: difference(angled, await shot({}, 'flat'), roi) }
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
const report = { firstBends: [], cases: [], curls: [], grains: [], timings: [], failures: [] }
/** Keeps a failed check for the end, so one run reports every case. */
function judge(run) {
  try {
    run()
  } catch (error) {
    if (!(error instanceof assert.AssertionError)) throw error
    report.failures.push(error.message)
  }
}
try {
  await mkdir(output, { recursive: true })
  const candidate = await serve(staged),
    before = reference ? await serve(reference) : null
  const browser = await launchChrome({
    executablePath: requireChrome(),
    headless: true,
    args: [...WEBGPU_CHROME_ARGS, '--enable-features=CanvasDrawElement'],
  })
  cleanup.push(() => browser.close())
  report.browser = await browser.version()
  for (const test of firstBends) {
    const row = await firstBend(browser, candidate, test)
    report.firstBends.push(row)
    judge(() => checkFirstBend(row))
  }
  for (const test of cases) {
    const current = await pixels(browser, candidate, test, 'after')
    const after = current.measurements
    const row = { after }
    report.cases.push(row)
    judge(() => check(after))
    if (before) {
      const previous = await pixels(browser, before, test, 'before')
      row.original = previous.measurements
      judge(() => assert.equal(after.flat, row.original.flat, 'Flat pixels changed between packages'))
      row.rigidDelta = current.references.map((image, i) =>
        difference(image, previous.references[i], { x: 0, y: 0, w: image.width, h: image.height }),
      )
      for (const delta of row.rigidDelta)
        judge(() => assert.ok(delta.max <= 1 && delta.mean <= 0.001, 'Rigid reference colors changed: ' + JSON.stringify({ params: test, delta })))
    }
  }
  for (const test of curls) {
    const row = { after: await curl(browser, candidate, test, 'after') }
    report.curls.push(row)
    if (before) row.original = await curl(browser, before, test, 'before')
    judge(() => checkCurl(row.after))
    judge(() => checkSteps(row.after))
  }
  for (const test of grains) {
    const row = await grain(browser, candidate, test)
    report.grains.push(row)
    judge(() => assert.ok(row.control.mean > 1, 'The angle did not change the grain: ' + JSON.stringify(row)))
    judge(() => assert.ok(row.error.mean < 0.5, 'The grain is not turned like the sheet: ' + JSON.stringify(row)))
  }
  await visit(browser, candidate, { preset: 'opaque', axis: 'y', angle: 122, frontOnly: '' }, async (page) => {
    await page.evaluate(() => window.foldCheck.display('fold', 122, -1))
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
              p.evaluate(() => window.foldCheck.measure()),
            )
          }
          report.timings.push({ block, preset, shape, pair })
        }
  assert.deepEqual(report.failures, [])
} finally {
  await writeFile(path.join(output, 'fold.json'), JSON.stringify(report, null, 2) + '\n')
  for (const close of cleanup.reverse()) await close()
}
