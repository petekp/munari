// No-GPU gate — every public demo, in a Chrome with its GPU process
// disabled, shows its page HTML and a notice that names why the effect is
// missing.
//
// The law: with no WebGPU adapter and no WebGL 2, each demo finishes loading
// (its <Loading> boundary reports loaded, not a late notice), its frame shows
// readable page text, offers no control for a renderer that cannot start,
// and it explains the missing effect: the lab's "Effect
// unavailable" notice with the refusal code its renderer gives, or the
// demo's own explanation where the lab omits the notice (EXPLANATIONS).
//
// The fault: until 2026-12-19 a three.js demo whose renderer could not start
// reported nothing, so its <Loading> waited on the renderer until the lab's
// 4 s late notice revealed it, and only /gpu Surfaces told the page why. On
// the M2 (Chrome 159, --disable-gpu) the six three.js demos revealed after
// 4.7–5.4 s with no notice, and Review Notes' stage area stayed blank.
//
// The flags: --disable-gpu --disable-software-rasterizer removes both
// WebGPU and WebGL 2 (the flag probe of 2026-12-19 on Chrome 159: no adapter
// and a null webgl2 context). JavaScript stubs of requestAdapter and
// getContext, which gate:degraded uses, leave Chrome's own GPU process up, so
// they cannot show what a machine with no GPU shows. The gate first checks
// that the flags took effect, and fails when they did not.
//
// NO_GPU_FAULT=<name> serves the named fault from sourcePatches.mjs; the
// gate then fails as a clean run would, and faults.mjs says which demos
// must catch it.
//
// Ownership: the library reports refusals (SurfaceCanvas, SurfaceRoot,
// browserRefusal.ts); the lab shows the notice (App.tsx) and records why a
// scene was revealed (siteOpening.ts); this gate observes both.
//
// Limits: the ink share counts the whole frame, so a partly blank stage can pass.
// Software rendering, Postcard's preview, and whether Logo's 3D sliders are
// disabled are unchecked.

import path from 'node:path'
import { createServer } from 'vite'
import { failureOf, writeFaultReport } from '../faultReport.mjs'
import { findChrome, launchChrome } from '../findChrome.mjs'
import { decodePng } from '../quality/png.mjs'
import { sourcePatchPlugin } from '../sourcePatches.mjs'
import { faults, sourcePatches } from './sourcePatches.mjs'
import { armHardDeadline } from '../hardDeadline.mjs'

const repoRoot = path.resolve(import.meta.dirname, '..', '..')
const labRoot = path.join(repoRoot, 'apps', 'lab')
const strict = process.env.STRICT_CAPABILITY === '1'
const fault = process.env.NO_GPU_FAULT || null
if (fault && !faults[fault]) throw new Error(`NO_GPU_FAULT=${fault} names no fault; known: ${Object.keys(faults).join(', ')}`)

const NO_GPU_ARGS = ['--disable-gpu', '--disable-software-rasterizer']
// The lab's SceneLoading sends its late notice at 4000 ms; a reveal waits
// for fonts after that, so 12 s leaves room on a slow runner.
const REVEAL_TIMEOUT_MS = 12_000
// The share of a demo's laid-out page text, outside the lab's notice and
// Tweaks controls, that must show ink. Each demo is judged against its own
// text, so Logo's six-letter wordmark passes as a long page does. With no GPU
// (M2, 2026-12-20) Plume showed the least, 111 of 246 characters, since its
// scattered single letters sit on a faint ground; every other demo showed 88%
// or more. A blank stage over the page showed 0 for every demo it covered.
const MIN_INKED_SHARE = 0.25
// Luma range inside a text box that counts as ink: the dimmest page text,
// the shell's grey caption on white, spans about 140; a box of one flat
// colour spans 0.
const INK_CONTRAST = 48
// A page whose text arrives after the reveal gets this long to show it.
const TEXT_SETTLE_MS = 3000
// The lab's own furniture inside the frame, which is not page HTML.
const LAB_CONTROLS = '.trial-notice, .tuning-opener, .tuning-panel'
// A demo the lab omits the notice for names its own explanation, matched in
// the frame by selector and text. Postcard's lamp fails with no GPU, so the
// page goes native and its note says the form still works and offers a
// recorded preview (PostcardForm.tsx).
// The /gpu demos have no <Loading>; the lab reveals them once fonts load
// (App.tsx GpuPageReady), so they record no reveal cause. Every other demo
// must record one.
const NO_LOADING_BOUNDARY = new Set(['flight', 'selection', 'tear-planner'])
// The refusal each notice must carry: a /gpu Surface finds no adapter, and a
// three.js SurfaceCanvas finds neither WebGPU nor WebGL 2.
const expectedRefusal = (scene) => (NO_LOADING_BOUNDARY.has(scene) ? 'adapter-unavailable' : 'renderer-unavailable')
const EXPLANATIONS = {
  postcard: { selector: '.postcard-note', text: 'The form works here. Play the 3D preview.' },
}
// Controls that ask for a renderer, which must not show while that renderer
// cannot start. Logo's HTML and 3D buttons offered a 3D view that pressing
// never reached (2026-12-20).
const RENDERER_CONTROLS = {
  logo: '[data-renderer]',
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function skip(reason) {
  const message = `no-gpu gate SKIPPED: ${reason}`
  console.warn(process.env.GITHUB_ACTIONS ? `::warning::${message}` : message)
  process.exit(strict ? 1 : 0)
}

const chromePath = findChrome()
if (!chromePath) skip('no Chrome executable found (set CHROME_PATH)')

let browser
let server
const deadline = armHardDeadline(import.meta.url, () => browser?.process()?.kill('SIGKILL'))

const cases = []
const record = (label, failure) => {
  cases.push({ label, failure })
  console.log(failure === null ? `ok   ${label}` : `FAIL ${label}: ${failure}`)
}

async function checkFlags(port) {
  const page = await browser.newPage()
  try {
    await page.goto(`http://localhost:${port}/no-gpu-blank.html`)
    const gpu = await page.evaluate(async () => ({
      adapter: Boolean(await navigator.gpu?.requestAdapter()),
      webgl2: Boolean(document.createElement('canvas').getContext('webgl2')),
    }))
    if (gpu.adapter || gpu.webgl2) throw new Error(`Chrome ignored ${NO_GPU_ARGS.join(' ')}: WebGPU adapter ${gpu.adapter}, WebGL 2 ${gpu.webgl2}`)
  } finally {
    await page.close()
  }
}

// Each laid-out text run of page HTML in the frame, in frame coordinates.
// A Surface's source host keeps a copy of its content at the same place, so
// its text would count twice: Genie, Logo and Review notes doubled this way
// (M2, 2026-12-20).
function pageTextRuns(frame) {
  return frame.evaluate((labControls) => {
    const runs = []
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
    const range = document.createRange()
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = node.textContent.trim()
      if (!text || !node.parentElement || node.parentElement.closest(`${labControls}, [data-munari-source-host]`)) continue
      range.selectNodeContents(node)
      const box = range.getBoundingClientRect()
      const onScreen = box.width > 0 && box.height > 0 && box.right > 0 && box.bottom > 0 && box.left < innerWidth && box.top < innerHeight
      if (onScreen) runs.push({ x: box.left, y: box.top, width: box.width, height: box.height, length: text.length })
    }
    return runs
  }, LAB_CONTROLS)
}

// Characters of page text, and how many of them show ink on screen. Reading pixels, not
// styles, catches text that is hidden and text that something opaque
// covers, such as a canvas that never drew.
async function inkedText(page, frame, frameBox) {
  const runs = await pageTextRuns(frame)
  // The lab's notice can sit inside a text run's box, and its white panel
  // reads as that run's ink: Review notes' hint passed over a blank stage
  // this way (M2, 2026-12-20). The screenshot leaves the controls out.
  const hidden = await frame.addStyleTag({ content: `${LAB_CONTROLS} { visibility: hidden !important; }` })
  const shot = decodePng(Buffer.from(await page.screenshot({ type: 'png' })))
  await hidden.evaluate((style) => style.remove())
  let inked = 0
  for (const run of runs) {
    const left = Math.max(0, Math.floor(frameBox.x + run.x))
    const top = Math.max(0, Math.floor(frameBox.y + run.y))
    const right = Math.min(shot.width, Math.ceil(frameBox.x + run.x + run.width))
    const bottom = Math.min(shot.height, Math.ceil(frameBox.y + run.y + run.height))
    let darkest = 255
    let lightest = 0
    for (let y = top; y < bottom; y++) {
      for (let x = left; x < right; x++) {
        const i = (y * shot.width + x) * 4
        const luma = 0.2126 * shot.data[i] + 0.7152 * shot.data[i + 1] + 0.0722 * shot.data[i + 2]
        darkest = Math.min(darkest, luma)
        lightest = Math.max(lightest, luma)
      }
    }
    if (lightest - darkest >= INK_CONTRAST) inked += run.length
  }
  return { inked, total: runs.reduce((sum, run) => sum + run.length, 0) }
}

const showsEnoughText = ({ inked, total }) => total > 0 && inked >= total * MIN_INKED_SHARE

async function checkDemo(port, scene) {
  const page = await browser.newPage()
  try {
    await page.setViewport({ width: 1280, height: 820, deviceScaleFactor: 1 })
    await page.goto(`http://localhost:${port}/?scene=${scene}`, { waitUntil: 'load' })
    const frame = await (await page.waitForSelector('iframe', { timeout: REVEAL_TIMEOUT_MS })).contentFrame()
    await frame.waitForFunction(() => document.documentElement.dataset.pageReady === 'true', { timeout: REVEAL_TIMEOUT_MS })
      .catch(() => { throw new Error(`the page never revealed within ${REVEAL_TIMEOUT_MS} ms`) })
    const reveal = await frame.evaluate(() => document.documentElement.dataset.sceneReveal ?? null)
    if (NO_LOADING_BOUNDARY.has(scene) !== (reveal === null)) throw new Error(`the frame recorded reveal cause ${reveal}, but the gate expects ${NO_LOADING_BOUNDARY.has(scene) ? 'none' : 'one'}`)
    if (reveal === 'late') throw new Error('stayed on Loading: the page revealed on the late notice, not because the scene loaded')
    // The shell's cover fades out over the frame after it reports ready, and
    // text read mid-fade shows ink that a blank stage does not (siteOpening.ts
    // revealSite drops data-opening when the fade ends).
    await page.waitForFunction(() => !document.documentElement.hasAttribute('data-opening'), { timeout: REVEAL_TIMEOUT_MS })
      .catch(() => { throw new Error(`the shell's cover never finished revealing within ${REVEAL_TIMEOUT_MS} ms`) })
    const frameBox = await (await frame.frameElement()).boundingBox()
    if (!frameBox) throw new Error('the demo frame has no box')
    let text = await inkedText(page, frame, frameBox)
    for (const settleBy = Date.now() + TEXT_SETTLE_MS; !showsEnoughText(text) && Date.now() < settleBy;) {
      await sleep(100)
      text = await inkedText(page, frame, frameBox)
    }
    if (!showsEnoughText(text)) throw new Error(`empty stage: the frame shows ${text.inked} of its ${text.total} characters of page text outside Surface source hosts`)
    const own = EXPLANATIONS[scene]
    if (own) {
      const text = await frame.evaluate((selector) => document.querySelector(selector)?.textContent?.trim() ?? null, own.selector)
      if (text !== own.text) throw new Error(`named no reason: ${own.selector} shows ${JSON.stringify(text)}, not its explanation`)
      return
    }
    const notice = await frame.evaluate(() => {
      const element = document.querySelector('.trial-notice')
      return element ? { summary: element.querySelector('summary')?.textContent ?? '', refusal: element.dataset.refusal ?? null } : null
    })
    if (notice?.refusal == null) throw new Error(`named no reason: the notice ${notice ? `"${notice.summary}" carries no refusal` : 'is missing'}`)
    if (notice.refusal !== expectedRefusal(scene)) throw new Error(`named the wrong reason: ${notice.refusal}, not ${expectedRefusal(scene)}`)
    // The controls show until the renderer has tried and refused, which the
    // notice above has already seen; the page may take a render to follow.
    const rendererControls = RENDERER_CONTROLS[scene]
    if (rendererControls) {
      await frame.waitForFunction((selector) => document.querySelectorAll(selector).length === 0, { timeout: TEXT_SETTLE_MS }, rendererControls)
        .catch(async () => {
          const shown = await frame.evaluate((selector) => document.querySelectorAll(selector).length, rendererControls)
          throw new Error(`offers a renderer that cannot start: ${shown} controls match ${rendererControls}`)
        })
    }
  } finally {
    await page.close()
  }
}

try {
  browser = await launchChrome({
    executablePath: chromePath,
    headless: true,
    args: [...NO_GPU_ARGS, '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding'],
  })
  server = await createServer({
    root: labRoot,
    logLevel: 'silent',
    server: { port: 0 },
    plugins: [
      sourcePatchPlugin('no-gpu', sourcePatches, () => ({ fault })),
      {
        name: 'no-gpu-blank',
        configureServer(vite) {
          vite.middlewares.use('/no-gpu-blank.html', (_request, response) => response.end('<!doctype html><title>blank</title>'))
        },
      },
    ],
  })
  await server.listen()
  const port = server.httpServer.address().port
  const { DEMOS } = await server.ssrLoadModule('/src/components/sceneCatalog.ts')
  const scenes = DEMOS.map((demo) => demo.id)
  if (scenes.length === 0) throw new Error('sceneCatalog.ts lists no demos')

  try {
    await checkFlags(port)
    record('flags', null)
  } catch (error) {
    record('flags', failureOf(error))
    throw error
  }
  for (const scene of scenes) {
    try {
      await checkDemo(port, scene)
      record(scene, null)
    } catch (error) {
      record(scene, failureOf(error))
    }
  }
} finally {
  clearTimeout(deadline)
  await browser?.close()
  await server?.close()
}

writeFaultReport(fault, cases)
const failed = cases.filter((entry) => entry.failure !== null)
console.log(failed.length ? `no-gpu gate: ${failed.length} of ${cases.length} cases failed` : `no-gpu gate: ${cases.length} cases passed`)
process.exit(failed.length ? 1 : 0)
