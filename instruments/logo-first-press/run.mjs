// logo-first-press — what the logo's first press of 3D costs the main thread,
// and whether the letters' materials were built before it.
//
// The fault, 2026-12-08 (headless Chrome 159 on an M2 MacBook Pro, DPR 2, 4
// loads): the first press dropped one frame for 150-167 ms. three ran twelve
// node builds in that frame, two for each of the six letters, about 10 ms
// apiece: a new material instance builds again, and the letters mount only
// when the Surface lifts. Each letter's ripple buffer was also named after its
// node id, so the six letters' shaders differed and none could share a
// pipeline.
//
// It fails when the press runs any node build or any blocking pipeline build,
// or when the letters' shader is not one module at load. The blur behind the
// material shader (logoFields) was the late one: its first pass ran after the
// page let go and froze an iPhone for 311-400 ms (2026-12-29).
//
// Turning Extrude on once rebuilt all six letters' shaders, because the form
// switch set needsUpdate with each letter's depthWrite: a 103-119 ms frame,
// 49-67 ms of it blocking (m2, Chrome 159, 5 rounds, 2026-12-16). It fails
// when turning Extrude on runs any node build or leaves the letters skipping
// depth. Frame gaps and Long Animation Frames are reported, not judged: they
// belong to the machine. The gate's code coverage lengthens them: before the
// fix, the press gap was 233-250 ms under the gate.
//
// The first load also moves the lifted word's canvas 23,37 px by a transform,
// which raises no resize or scroll, and fails when the drawn letters move
// with it: they map their page boxes through the canvas's live rect, and
// R3F's size kept the old left and top (r2-followups, 2026-12-12).
//
// LOADS sets the page loads (default 2). No fault is planted. By hand, removing
// <LogoPrewarm> or the ripple buffer's setName, or restoring needsUpdate on the
// depth flip, made it fail (2026-12-08 and 2026-12-16).

import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from '../checkServer.mjs'
import { launchChrome, requireChrome } from '../findChrome.mjs'
import { WEBGPU_CHROME_ARGS } from '../webgpuChrome.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const labRoot = path.resolve(here, '..', '..', 'apps', 'lab')
const LOADS = Number(process.env.LOADS ?? 2)
// The name the letter material gives its ripple buffer (logoNodes), which
// marks the letter shader among the page's modules.
const LETTER_SHADER_MARK = 'letterRipples'
// The call that starts each of three's node builds, in its development bundle.
// buildNodeBuilder, counted before 2026-12-29, runs only for a compile ahead of
// a draw, so a build inside a draw went uncounted.
const NODE_BUILD = '_createNodeBuilder'

const INSTALL = (mark) => {
  const log = { frames: [], loaf: [], letterShaders: [], blockingPipelines: [] }
  window.__lfp = log
  const tick = (t) => {
    log.frames.push(t)
    requestAnimationFrame(tick)
  }
  requestAnimationFrame(tick)
  new PerformanceObserver((list) => {
    for (const e of list.getEntries()) log.loaf.push({ start: e.startTime, duration: e.duration, blocking: e.blockingDuration })
  }).observe({ type: 'long-animation-frame', buffered: true })
  if (!('GPUDevice' in globalThis)) return
  const createShaderModule = GPUDevice.prototype.createShaderModule
  GPUDevice.prototype.createShaderModule = function (descriptor) {
    const code = descriptor.code ?? ''
    if (code.includes(mark)) log.letterShaders.push({ at: performance.now(), stage: code.includes('@vertex') ? 'vertex' : 'fragment', code })
    return createShaderModule.call(this, descriptor)
  }
  const createRenderPipeline = GPUDevice.prototype.createRenderPipeline
  GPUDevice.prototype.createRenderPipeline = function (descriptor) {
    log.blockingPipelines.push({ at: performance.now(), label: descriptor.label ?? '' })
    return createRenderPipeline.call(this, descriptor)
  }
}

// A transform moves the canvas this far; the letters must stay where they were.
const CANVAS_SHIFT = { x: 23, y: 37 }
// The letters float and breathe while they are read, a few px between reads.
// A letter mapped through a stale rect moves the whole 43.6 px shift.
const LETTER_DRIFT_PX = 8

// Each letter mesh's center on screen, in client px, through the canvas's rect.
const letterCenters = (page) => page.evaluate(() => {
  const { scene, camera, gl } = window.__r3f
  const rect = gl.domElement.getBoundingClientRect()
  const centers = []
  for (let i = 0; ; i++) {
    const mesh = scene.getObjectByName(`logo-letter-${i}`)
    if (!mesh) break
    const p = mesh.getWorldPosition(mesh.position.clone()).project(camera)
    centers.push({ x: rect.left + ((p.x + 1) / 2) * rect.width, y: rect.top + ((1 - p.y) / 2) * rect.height })
  }
  return centers
})

const waitFrames = (page, count) => page.evaluate((n) => new Promise((resolve) => {
  let left = n
  const step = () => (--left <= 0 ? resolve() : requestAnimationFrame(step))
  requestAnimationFrame(step)
}), count)

async function checkMovedCanvas(page) {
  await page.mouse.move(1270, 850)
  await new Promise((r) => setTimeout(r, 1000))
  const before = await letterCenters(page)
  if (before.length === 0) return ['moved canvas: no letter meshes named logo-letter-N in the scene']
  await page.evaluate((transform) => { document.querySelector('.logo-canvas').style.transform = transform }, `translate(${CANVAS_SHIFT.x}px, ${CANVAS_SHIFT.y}px)`)
  await waitFrames(page, 10)
  const after = await letterCenters(page)
  await page.evaluate(() => { document.querySelector('.logo-canvas').style.transform = '' })
  const drift = before.map((b, i) => Math.hypot(after[i].x - b.x, after[i].y - b.y))
  console.log(JSON.stringify({ movedCanvasLetterDriftPx: drift.map((d) => Math.round(d * 10) / 10) }))
  return drift.flatMap((d, i) => (d > LETTER_DRIFT_PX ? [`moved canvas: letter ${i} moved ${d.toFixed(1)} px when its canvas moved ${CANVAS_SHIFT.x},${CANVAS_SHIFT.y} px`] : []))
}

const gaps = (frames, from, to) => {
  const out = []
  for (let i = 1; i < frames.length; i++) if (frames[i - 1] >= from && frames[i] <= to) out.push(frames[i] - frames[i - 1])
  return out
}

// V8 leaves a function out of a coverage take when it did not run, so only the
// load's count proves that the gate can see it.
function nodeBuilds(coverage) {
  let calls = 0
  for (const script of coverage) {
    if (!script.url.includes('three')) continue
    for (const fn of script.functions) if (fn.functionName === NODE_BUILD) calls += fn.ranges[0].count
  }
  return calls
}

const server = await createServer({ root: labRoot, logLevel: 'warn', server: { port: 0 } })
await server.listen()
const base = server.resolvedUrls.local[0]
const failures = []
try {
  for (let load = 0; load < LOADS; load++) {
    const browser = await launchChrome({
      executablePath: requireChrome(),
      headless: true,
      defaultViewport: null,
      args: [...WEBGPU_CHROME_ARGS, '--enable-features=CanvasDrawElement', '--window-size=1280,860', '--hide-scrollbars', '--force-device-scale-factor=2'],
    })
    try {
      const page = await browser.newPage()
      await page.evaluateOnNewDocument(INSTALL, LETTER_SHADER_MARK)
      const cdp = await page.createCDPSession()
      await cdp.send('Profiler.enable')
      await cdp.send('Profiler.startPreciseCoverage', { callCount: true, detailed: true })
      await page.goto(base + '?scene=logo&framed', { waitUntil: 'load' })
      await page.waitForSelector('.logo-word', { timeout: 60000 })
      await page.waitForSelector('button[data-renderer="gl"]', { timeout: 30000 })
      // The letters' shader marks the end of the prewarm. Without one, the
      // press is still measured, so the failure names what the press built.
      await page.waitForFunction(() => window.__lfp.letterShaders.length > 0, { timeout: 15000 }).catch(() => {})
      // The page at rest, the baseline the press is read against.
      await new Promise((r) => setTimeout(r, 2000))
      const buildsAtLoad = nodeBuilds((await cdp.send('Profiler.takePreciseCoverage')).result)
      if (buildsAtLoad === 0) throw new Error(`no call to ${NODE_BUILD} in three's scripts during the load: the gate cannot see node builds`)
      const pressedAt = await page.evaluate(() => performance.now())
      await page.click('button[data-renderer="gl"]')
      await page.waitForFunction(() => document.querySelector('.logo-canvas')?.getAttribute('data-holds') === 'true', { timeout: 10000, polling: 'raf' })
      const holdsAt = await page.evaluate(() => performance.now())
      await new Promise((r) => setTimeout(r, 1000))
      const { result } = await cdp.send('Profiler.takePreciseCoverage')
      const builds = nodeBuilds(result)
      const page_ = await page.evaluate(() => ({ frames: window.__lfp.frames, loaf: window.__lfp.loaf, shaders: window.__lfp.letterShaders, blocking: window.__lfp.blockingPipelines }))
      const atPress = gaps(page_.frames, pressedAt - 20, holdsAt + 1000)
      const atLoad = gaps(page_.frames, 0, pressedAt - 1000)
      const rest = gaps(page_.frames, pressedAt - 1000, pressedAt)
      const built = page_.shaders.filter((s) => s.at < pressedAt)
      const distinct = ['vertex', 'fragment'].map((stage) => new Set(built.filter((s) => s.stage === stage).map((s) => s.code)).size)
      const round = (v) => Math.round(v)
      const blocking = page_.blocking.filter((p) => p.at >= pressedAt)
      const row = {
        load,
        nodeBuildsAtLoad: buildsAtLoad,
        nodeBuildsAtPress: builds,
        blockingPipelinesAtPress: blocking.map((p) => `${p.label} +${round(p.at - pressedAt)}`),
        blockingPipelinesAtLoad: page_.blocking.length - blocking.length,
        letterShadersAtLoad: distinct.join('+'),
        letterShadersAtPress: page_.shaders.filter((s) => s.at >= pressedAt).length,
        pressToSceneMs: round(holdsAt - pressedAt),
        restMaxGapMs: round(Math.max(...rest)),
        pressMaxGapMs: round(Math.max(...atPress)),
        pressLongFrames: page_.loaf.filter((e) => e.start >= pressedAt - 20 && e.start <= holdsAt + 1000).map((e) => `${round(e.duration)}/${round(e.blocking)}`),
        loadMaxGapMs: round(Math.max(...atLoad)),
        loadLongFrames: page_.loaf.filter((e) => e.start < pressedAt - 1000).map((e) => `${round(e.duration)}/${round(e.blocking)}`),
      }
      // Extrude off zero makes every letter write depth.
      // Counted on meshes, so a setter that changes nothing, or a solid
      // material that still skips depth, fails instead of passing with no
      // builds.
      const depthWriters = () =>
        page.evaluate(() => {
          let n = 0
          window.__r3f.scene.traverse((o) => {
            if (o.isMesh && o.material?.depthWrite === true) n++
          })
          return n
        })
      const writersBefore = await depthWriters()
      await cdp.send('Profiler.takePreciseCoverage')
      const extrudedAt = await page.evaluate(() => performance.now())
      await page.evaluate(() => window.__logo.setKnob('extrude', 40))
      await new Promise((r) => setTimeout(r, 1000))
      const extrudeBuilds = nodeBuilds((await cdp.send('Profiler.takePreciseCoverage')).result)
      row.depthWritersAddedAtExtrude = (await depthWriters()) - writersBefore
      const extrudeLoaf = await page.evaluate(() => window.__lfp.loaf)
      row.nodeBuildsAtExtrude = extrudeBuilds
      row.extrudeLongFrames = extrudeLoaf.filter((e) => e.start >= extrudedAt - 20).map((e) => `${round(e.duration)}/${round(e.blocking)}`)
      console.log(JSON.stringify(row))
      if (builds > 0) failures.push(`load ${load}: the first press ran ${builds} node builds`)
      if (blocking.length > 0) failures.push(`load ${load}: the first press built ${blocking.length} pipelines with the blocking call: ${row.blockingPipelinesAtPress.join(', ')}`)
      if (extrudeBuilds > 0) failures.push(`load ${load}: turning Extrude on ran ${extrudeBuilds} node builds`)
      if (row.depthWritersAddedAtExtrude < 6) failures.push(`load ${load}: turning Extrude on made ${row.depthWritersAddedAtExtrude} letter meshes write depth, expected 6`)
      if (distinct.some((n) => n !== 1)) failures.push(`load ${load}: ${distinct.join(' vertex + ')} fragment letter shaders at load, expected one of each`)
      if (load === 0) failures.push(...(await checkMovedCanvas(page)))
    } finally {
      await browser.close()
    }
  }
} finally {
  await server.close()
}
console.log('Long frames read duration/blocking ms.')
if (failures.length) {
  for (const f of failures) console.error('FAIL ' + f)
  process.exit(1)
}
console.log(`logo-first-press: PASS, ${LOADS} loads`)
