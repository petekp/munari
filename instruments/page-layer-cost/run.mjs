// Page layer cost probe — what the layer on each Surface page slot costs:
// thread time per frame while the page scrolls, the work and latency of the
// first frame after mounting the Surfaces, and tile memory, with 1, 10 and 50
// Surfaces on one page.
//
// The law under test: every Surface page slot carries `will-change:
// transform`, so Chrome paints its text the way the canvas copy does
// (decisions.md #89). That makes each slot a compositor layer with its own
// tiles. The probe prices that layer; it does not judge the text.
//
// Method: one page load per run. For each count the page mounts the cards and
// runs PAIRS pairs of blocks, one arm with the library's layer and one with an
// !important `will-change: auto` override, alternating which arm goes first
// (ABBA). Each block records its own trace:
// - first frame: unmount, set the arm, mount the cards; the latency from the
//   commit to the second animation-frame callback after it, which stops
//   before that frame's paint and raster, and each thread group's busy time
//   in the MOUNT_WINDOW_MS after it;
// - layers: CDP LayerTree's layer count after a settle, which must exceed the
//   other arm's by at least the count, or the arms did not differ, and the
//   area in device px of the layers that draw content;
// - memory: a detailed memory-infra dump, the page renderer's
//   `cc/tile_memory` and the GPU process's `gpu` total;
// - frame cost: while the page scrolls 600 px down and back, each thread
//   group's busy time per animation frame, and the 95th-percentile frame
//   interval.
// Busy time is the union of a thread's top-level trace events. Thread groups:
// the page renderer's main thread, its compositor thread, its raster workers,
// and every thread of the GPU process. Results are paired differences (layer
// minus no layer) per count. Memory reads lower in the first block of each
// pair whichever arm runs there (2026-12-05: −37.5 and +37.5 MiB of tiles at
// 50 Surfaces), so each metric also gets a position-adjusted difference: the
// mean of the median difference over layer-first pairs and over layer-second
// pairs.
//
// Limits: one machine and its GPU; headless Chrome draws to no display; the
// scroll is `window.scrollTo` each frame, so every frame commits from the main
// thread, which a compositor-driven user scroll may skip, and the frame cost
// likely reads higher than a user's scroll pays (unverified); the cards rest
// on the page and never enter the scene, so capture and scene rendering are absent from both arms;
// busy time is wall time inside tasks, not CPU time, and GPU execution time
// is not timed; macOS rasters in the GPU process, so the raster group reads
// zero there; Linux's software rasterizer, where the layer changes text
// antialiasing, is not measured.
//
//   STRICT_CAPABILITY=1 npm run probe:page-layer-cost
//   PLC_COUNTS=1,10,50 PLC_PAIRS=6 PLC_OUT=<file.json>

import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import path from 'node:path'
import { createServer } from '../checkServer.mjs'
import { launchChrome, requireChrome } from '../findChrome.mjs'
import { WEBGPU_CHROME_ARGS } from '../webgpuChrome.mjs'
import { servePages } from '../fixturePage.mjs'
import { median } from '../meanInterval.mjs'

const here = import.meta.dirname
const labRoot = path.resolve(here, '../../apps/lab')
const COUNTS = (process.env.PLC_COUNTS ?? '1,10,50').split(',').map(Number)
const PAIRS = Number(process.env.PLC_PAIRS ?? '6')
const strict = process.env.STRICT_CAPABILITY === '1'
// A quiet second after a mount, so tiles are rastered and freed before a dump.
const SETTLE_MS = 1000
// Raster of the mounted cards finishes after the frame that shows them.
const MOUNT_WINDOW_MS = 500
const SCROLL_MS = 2000
const SCROLL_PX = 600
// The first frames of a scroll block pay for rastering the newly exposed rows.
const WARM_FRAMES = 10
const GROUPS = ['rendererMain', 'compositor', 'raster', 'gpuProcess']

const fixtureHtml = `<!doctype html><link rel="icon" href="data:,"><div id="root"></div><script type="module" src="/@fs/${path.join(here, 'fixture.tsx')}"></script>`
const fixturePlugin = servePages('page-layer-cost-fixture', { '/__page-layer-cost.html': fixtureHtml })

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const quantile = (values, q) => [...values].sort((a, b) => a - b)[Math.min(values.length - 1, Math.floor(values.length * q))]
const round = (value) => Math.round(value * 1000) / 1000
const sum = (values) => values.reduce((total, value) => total + value, 0)

/** Busy ms per thread group between two trace timestamps. */
function busyMs(events, from, to) {
  const processNames = new Map(events.filter((e) => e.ph === 'M' && e.name === 'process_name').map((e) => [e.pid, e.args.name]))
  const threadNames = new Map(events.filter((e) => e.ph === 'M' && e.name === 'thread_name').map((e) => [`${e.pid}:${e.tid}`, e.args.name]))
  const rendererPid = events.find((e) => e.name === 'TimeStamp' && e.args?.data?.message?.startsWith('plc:'))?.pid
  assert.ok(rendererPid, 'the trace has no window markers')
  const group = (e) => {
    if (processNames.get(e.pid) === 'GPU Process') return 'gpuProcess'
    if (e.pid !== rendererPid) return null
    const thread = threadNames.get(`${e.pid}:${e.tid}`) ?? ''
    if (thread === 'CrRendererMain') return 'rendererMain'
    if (thread === 'Compositor') return 'compositor'
    if (thread.startsWith('CompositorTileWorker')) return 'raster'
    return null
  }
  const threads = new Map()
  for (const e of events) {
    if (e.ph !== 'X' || e.cat !== 'toplevel' || !Number.isFinite(e.dur) || e.ts + e.dur <= from || e.ts >= to) continue
    const name = group(e)
    if (!name) continue
    const key = `${e.pid}:${e.tid}`
    if (!threads.has(key)) threads.set(key, { name, spans: [] })
    threads.get(key).spans.push([Math.max(e.ts, from), Math.min(e.ts + e.dur, to)])
  }
  const totals = Object.fromEntries(GROUPS.map((name) => [name, 0]))
  for (const { name, spans } of threads.values()) {
    spans.sort((a, b) => a[0] - b[0])
    let end = -Infinity
    for (const [start, stop] of spans) {
      if (stop <= end) continue
      totals[name] += (stop - Math.max(start, end)) / 1000
      end = stop
    }
  }
  return totals
}

/** The page renderer's tile memory and the GPU process's total, in MiB, from the one dump in a trace. */
function memoryMiB(events) {
  const processNames = new Map(events.filter((e) => e.ph === 'M' && e.name === 'process_name').map((e) => [e.pid, e.args.name]))
  const dumps = events.filter((e) => e.ph === 'v' && e.args?.dumps?.allocators)
  assert.equal(new Set(dumps.map((e) => e.id)).size, 1, 'expected one memory dump in the block')
  // The page's renderer is the one process that reports canvas memory.
  const renderer = dumps.find((e) => processNames.get(e.pid) === 'Renderer' && e.args.dumps.allocators.canvas)
  const gpu = dumps.find((e) => processNames.get(e.pid) === 'GPU Process')
  assert.ok(renderer && gpu, 'the memory dump lacks the page renderer or the GPU process')
  const size = (dump, name) => parseInt(dump.args.dumps.allocators[name]?.attrs?.size?.value ?? '0', 16) / 2 ** 20
  return { tileMiB: size(renderer, 'cc/tile_memory'), gpuMiB: size(gpu, 'gpu') }
}

const server = await createServer({ configFile: path.join(labRoot, 'vite.config.ts'), root: labRoot, logLevel: 'silent', server: { host: '127.0.0.1', port: 0 }, plugins: [fixturePlugin] })
await server.listen()
const browser = await launchChrome({
  executablePath: requireChrome(),
  headless: true,
  defaultViewport: null,
  args: [...WEBGPU_CHROME_ARGS, '--enable-features=CanvasDrawElement', '--force-device-scale-factor=2', '--window-size=1280,800',
    '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows'],
})

try {
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`))
  page.on('console', (msg) => { if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`) })
  await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/__page-layer-cost.html`, { waitUntil: 'load' })
  await page.waitForFunction(() => window.pageLayerCost?.ready, { timeout: 30_000 })
  const capability = await page.evaluate(() => window.pageLayerCost.capability)
  if (!capability) {
    console.warn('page-layer-cost: this Chrome lacks drawElementImage')
    if (strict) throw new Error('STRICT_CAPABILITY=1 requires drawElementImage')
  }
  const pageCdp = await page.createCDPSession()
  const tracing = await browser.target().createCDPSession()

  const layerTree = async () => {
    let layers = null
    const listener = (event) => { if (event.layers) layers = event.layers }
    pageCdp.on('LayerTree.layerTreeDidChange', listener)
    await pageCdp.send('LayerTree.enable')
    // Chrome 159 reports the layers at the next paint, not when the domain is enabled.
    // The mark that causes it stays until the report is read, so every report counts it.
    await page.evaluate(() => {
      const mark = document.createElement('i')
      mark.id = 'layer-report-mark'
      mark.style.cssText = 'position:absolute;top:0;left:0;width:1px;height:1px;background:#000'
      document.body.append(mark)
    })
    for (let wait = 0; layers === null && wait < 40; wait++) await sleep(50)
    await pageCdp.send('LayerTree.disable')
    pageCdp.off('LayerTree.layerTreeDidChange', listener)
    await page.evaluate(() => document.getElementById('layer-report-mark').remove())
    assert.notEqual(layers, null, 'LayerTree reported no layers')
    // A layer that draws content is backed by tiles: its area bounds their size.
    return { layers: layers.length, drawnAreaPx: sum(layers.filter((layer) => layer.drawsContent).map((layer) => layer.width * layer.height)) }
  }

  const block = async (count, layer) => {
    const events = []
    const collect = ({ value }) => events.push(...value)
    tracing.on('Tracing.dataCollected', collect)
    const traceDone = new Promise((resolve) => tracing.once('Tracing.tracingComplete', resolve))
    await tracing.send('Tracing.start', { traceConfig: { recordMode: 'recordAsMuchAsPossible', includedCategories: ['toplevel', 'devtools.timeline', 'disabled-by-default-memory-infra'], excludedCategories: ['*'], memoryDumpConfig: { allowed_dump_modes: ['background', 'light', 'detailed'], triggers: [] } } })
    const firstFrameMs = await page.evaluate(async (count, layer, windowMs) => {
      const proof = window.pageLayerCost
      proof.mount(0)
      proof.setLayer(layer)
      await new Promise((resolve) => setTimeout(resolve, 300))
      console.timeStamp('plc:mount:start')
      const start = performance.now()
      proof.mount(count)
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      const latency = performance.now() - start
      await new Promise((resolve) => setTimeout(resolve, windowMs - latency))
      console.timeStamp('plc:mount:end')
      return latency
    }, count, layer, MOUNT_WINDOW_MS)
    assert.equal(await page.evaluate(() => window.pageLayerCost.slots()), count, 'the page mounted the wrong number of Surfaces')
    await sleep(SETTLE_MS)
    const tree = await layerTree()
    const { success } = await tracing.send('Tracing.requestMemoryDump', { deterministic: true, levelOfDetail: 'detailed' })
    assert.ok(success, 'the memory dump failed')
    const intervals = await page.evaluate(async (durationMs, distance) => {
      const times = []
      console.timeStamp('plc:scroll:start')
      await new Promise((resolve) => {
        const start = performance.now()
        const step = (now) => {
          times.push(now)
          const t = (now - start) / durationMs
          window.scrollTo(0, distance * (1 - Math.cos(t * 2 * Math.PI)) / 2)
          if (t < 1) requestAnimationFrame(step)
          else resolve()
        }
        requestAnimationFrame(step)
      })
      console.timeStamp('plc:scroll:end')
      window.scrollTo(0, 0)
      return times.slice(1).map((time, i) => time - times[i])
    }, SCROLL_MS, SCROLL_PX)
    await sleep(100)
    await tracing.send('Tracing.end')
    await traceDone
    tracing.off('Tracing.dataCollected', collect)

    const marker = (name) => {
      const event = events.find((e) => e.name === 'TimeStamp' && e.args?.data?.message === name)
      assert.ok(event, `the trace lacks ${name}`)
      return event.ts
    }
    const mount = busyMs(events, marker('plc:mount:start'), marker('plc:mount:end'))
    const scroll = busyMs(events, marker('plc:scroll:start'), marker('plc:scroll:end'))
    const frames = intervals.length
    const row = { count, layer, firstFrameMs, mountBusyMs: sum(Object.values(mount)), ...tree, ...memoryMiB(events), frames,
      frameP95Ms: quantile(intervals.slice(WARM_FRAMES), 0.95), frameBusyMs: sum(Object.values(scroll)) / frames }
    for (const name of GROUPS) row[`frame_${name}Ms`] = scroll[name] / frames
    return row
  }

  const blocks = []
  for (const count of COUNTS) {
    for (let pair = 0; pair < PAIRS; pair++) {
      const order = pair % 2 === 0 ? [true, false] : [false, true]
      for (const layer of order) blocks.push({ pair, ...(await block(count, layer)) })
    }
  }

  const metrics = ['firstFrameMs', 'mountBusyMs', 'frameBusyMs', ...GROUPS.map((name) => `frame_${name}Ms`), 'frameP95Ms', 'tileMiB', 'gpuMiB', 'layers', 'drawnAreaPx']
  const summary = {}
  for (const count of COUNTS) {
    const pairs = Array.from({ length: PAIRS }, (_, pair) => {
      const on = blocks.find((b) => b.count === count && b.pair === pair && b.layer)
      const off = blocks.find((b) => b.count === count && b.pair === pair && !b.layer)
      assert.ok(on.layers - off.layers >= count, `${count} Surfaces, pair ${pair}: ${on.layers} layers with the layer and ${off.layers} without`)
      assert.ok(on.frames >= 60 && off.frames >= 60, `${count} Surfaces, pair ${pair}: too few scroll frames (${on.frames}, ${off.frames})`)
      return { on, off }
    })
    summary[count] = Object.fromEntries(metrics.map((metric) => {
      const differences = pairs.map(({ on, off }) => on[metric] - off[metric])
      return [metric, {
        withLayer: round(median(pairs.map(({ on }) => on[metric]))),
        withoutLayer: round(median(pairs.map(({ off }) => off[metric]))),
        medianDifference: round(median(differences)),
        differenceRange: [round(Math.min(...differences)), round(Math.max(...differences))],
        pairsHigherWithLayer: differences.filter((d) => round(d) > 0).length,
        positionAdjustedDifference: round((median(differences.filter((_, pair) => pair % 2 === 0)) + median(differences.filter((_, pair) => pair % 2 === 1))) / 2),
      }]
    }))
  }
  assert.deepEqual(errors, [], `page errors: ${errors.join('; ')}`)
  const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim()
  const result = { commit: git('rev-parse', 'HEAD'), dirty: git('status', '--porcelain') !== '', chrome: await browser.version(), capability, counts: COUNTS, pairs: PAIRS, summary, blocks }
  if (process.env.PLC_OUT) writeFileSync(process.env.PLC_OUT, JSON.stringify(result, null, 2))
  console.log(JSON.stringify({ commit: result.commit, dirty: result.dirty, chrome: result.chrome, capability, summary }, null, 2))
} finally {
  await browser.close()
  await server.close()
}
