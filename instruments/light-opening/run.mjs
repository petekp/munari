// Lit page readiness — once a framed Light or Postcard page marks itself ready,
// its layout and resting shadows must not change. An early-ready control marks
// the document ready at first content; both checks must catch that failure.
// On Postcard the control also delays the actual shadow worker. Light has no
// worker, so its control delays the fonts its lighting waits for. A page
// loaded in a background tab past the native deadline must still light once
// shown, because the deadline counts only visible time. The stalled-worker
// case also delays Postcard's code, so the lab's reveal deadline passes
// before Postcard's own: the reveal must still wait for the native fallback.
// The late-scene-code case delays Postcard's code past the reveal's own 4 s
// deadline: the scene-code fallback's `holdLate` must hold the reveal for
// Postcard's.
import assert from 'node:assert/strict'
import {mkdir, readFile, writeFile} from 'node:fs/promises'
import path from 'node:path'
import {tmpdir} from 'node:os'
import {setTimeout as delay} from 'node:timers/promises'
import {build, preview} from 'vite'
import {setChromeViewport} from '../chromeViewport.mjs'
import { WEBGPU_CHROME_ARGS } from '../webgpuChrome.mjs'
import { launchChrome, requireChrome } from '../findChrome.mjs'
import {assertSceneWait, routeRequest, sceneFiles} from './requestControls.mjs'

const root = path.resolve(import.meta.dirname, '../../apps/lab')
const output = process.env.STARTUP_OUTPUT ?? path.join(tmpdir(), 'munari-light-opening')
// Decision #57: the native fallback deadline in lightOpening.ts, plus two
// animation frames and the sampler's own frame.
const NATIVE_DEADLINE_MS = 4000, NATIVE_SLACK_MS = 250
// Each page frame stamps its number into the top-left corner: a white and a
// black guard cell, then the bits, in 4 CSS-pixel cells. A recorded frame is
// matched to the page frame that drew it by this number. Its compositor
// timestamp can fall after a later frame's ready mark (2026-10-26:
// postcard-mobile counted a frame drawn before ready as after it, 2 runs in 4).
const STAMP_BITS = 12, STAMP_CELL = 4
const scenes = {
  light: {entry: 'src/scenes/light/Light.tsx', boxes: ['heading']},
  postcard: {entry: 'src/scenes/postcard/Postcard.tsx', boxes: ['card']},
}
const cases = [
  {name: 'light-desktop', scene: 'light'},
  {name: 'light-mobile-slow-fonts', scene: 'light', width: 390, height: 844, fontDelay: 700},
  {name: 'light-native-capture-fallback', scene: 'light', capture: false},
  {name: 'light-no-gpu-font-failure', scene: 'light', capture: false, gpu: false, brokenFonts: true},
  {name: 'light-early-ready-control', scene: 'light', early: true, fontDelay: 1000},
  {name: 'light-animated-entrance', scene: 'light', reduced: false},
  {name: 'light-background-tab', scene: 'light', hiddenMs: NATIVE_DEADLINE_MS + 2000},
  {name: 'postcard-desktop', scene: 'postcard'},
  {name: 'postcard-mobile', scene: 'postcard', width: 390, height: 844},
  {name: 'postcard-stalled-shadow-worker', scene: 'postcard', stalledWorker: true, sceneDelay: 600},
  {name: 'postcard-late-scene-code', scene: 'postcard', stalledWorker: true, sceneDelay: NATIVE_DEADLINE_MS + 1000},
  {name: 'postcard-early-ready-control', scene: 'postcard', early: true},
]
const selected = process.env.STARTUP_CASES?.split(',').map(name=>name.trim())
if(selected)assert.ok(selected.length>0&&selected.every(name=>cases.some(scenario=>scenario.name===name)),'STARTUP_CASES must name existing cases')

await mkdir(output, {recursive: true})
await build({root, logLevel: 'warn', build: {manifest: true}})
const server = await preview({root, logLevel: 'warn', preview: {host: '127.0.0.1', port: 0}})
const url = `http://127.0.0.1:${server.httpServer.address().port}`
const manifest=JSON.parse(await readFile(path.join(root,'dist/.vite/manifest.json'),'utf8'))
const sceneChunks=Object.entries(manifest).filter(([source,chunk])=>chunk.isDynamicEntry&&source.startsWith('src/scenes/')).map(([source,chunk])=>({source,file:'/'+chunk.file}))
assert.ok(Object.values(scenes).every(scene=>sceneChunks.some(chunk=>chunk.source===scene.entry)),'The probe must discover the scene entries before checking their requests')
const results = []
let browser

function assertControls(controls, states, readyMark, {scene, early, stalledWorker, fontDelay, brokenFonts, hiddenMs, sceneDelay}) {
  assert.ok(controls.entryDelayed>0,'The delayed entry control must intercept the actual entry script')
  if(early)assert.ok(controls.forcedReady,'The early-ready control must mark the document ready before the page does')
  if(early&&scene==='postcard')assert.ok(controls.workerDelayed>0,'The postcard control must delay the actual shadow worker')
  if(stalledWorker){
    assert.ok(controls.workerStalled>0,'The stalled-worker control must intercept the actual worker')
    // The deadline starts once the mounted page has its fonts.
    const start = Math.max(states.find(state => state.fonts === 'loaded')?.time ?? Infinity, states.find(state => state.content)?.time ?? Infinity)
    assert.ok(readyMark.time - start <= NATIVE_DEADLINE_MS + NATIVE_SLACK_MS, 'A stalled worker must fall back to native content within the deadline')
  }
  if(fontDelay)assert.ok(controls.fontsDelayed>0,'The font-delay control must intercept a requested font')
  assertSceneWait(controls, readyMark.time, sceneDelay, NATIVE_DEADLINE_MS)
  if(brokenFonts)assert.ok(controls.fontsFailed>0,'The font-failure control must abort a requested font')
  if(hiddenMs)assert.ok(controls.hiddenThroughDeadline,'The background-tab control must keep the page hidden past the deadline')
}

function assertOpening(result, {scene, early, reduced, capture, gpu, stalledWorker, fontDelay, brokenFonts, hiddenMs, sceneDelay}) {
  const {content, states, pixels, maximumShadowChange, scripts, errors, controls} = result
  const announced = states.filter(state => state.content && state.announced)
  const complete = states.findLast(state => state.content)
  assert.ok(announced.length && pixels.length > 1, 'The ready mark and its visible aftermath must be observed')
  assert.ok(pixels.every(frame => Number.isFinite(frame.error)), 'Every sampled shadow region must contain valid pixels')
  assert.equal(announced.some(state => !state.ready), early, 'Only the control may mark an unfinished page ready')
  const readyMark = states.find(state => state.announced)
  if (!early) assert.ok(readyMark.content, 'The ready mark must not come before the page has content')
  if (reduced) assert.equal(maximumShadowChange > .01, early, 'Only the control may change its resting shadows after the ready mark')
  if (!early) for (const state of announced) for (const name of scenes[scene].boxes) for (const key of ['x', 'y', 'width', 'height']) {
    assert.ok(Math.abs(state[name][key] - complete[name][key]) <= 1, `${name}.${key} moved after the ready mark`)
  }
  assert.equal(content.capture, capture)
  assert.equal(content.lit, gpu && !stalledWorker)
  assert.equal(content.overflow, false)
  const others = sceneChunks.filter(chunk => chunk.source !== scenes[scene].entry)
  assert.ok(!scripts.some(script => others.some(chunk=>script===chunk.file)), `${scene} must not fetch other demos`)
  assertControls(controls, states, readyMark, {scene, early, stalledWorker, fontDelay, brokenFonts, hiddenMs, sceneDelay})
  if (!gpu || stalledWorker) {
    if (scene === 'light') assert.notEqual(content.colour, 'rgba(0, 0, 0, 0)', 'Native headline ink must be visible')
    else assert.notEqual(content.buttonShadow, 'none', 'The native depth shadow must replace the lighting')
  }
  assert.deepEqual(errors, [])
}

function launchStartupBrowser({capture, gpu}) {
  return launchChrome({
    executablePath: requireChrome(),
    headless: process.env.HEADED !== '1', defaultViewport: null,
    signal: AbortSignal.timeout(30_000),
    args: [...WEBGPU_CHROME_ARGS,capture ? '--enable-features=CanvasDrawElement' : '--disable-features=CanvasDrawElement',
      '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', ...(!gpu ? ['--disable-webgl', '--disable-webgl2'] : [])],
  })
}

function startupSceneUrl(baseUrl, scene, capture) {
  return `${baseUrl}/?scene=${scene}&framed${capture ? '' : '&capture=none'}`
}

async function measure({name, scene, width = 1440, height = 1000, capture = true, gpu = true, early = false, fontDelay = 0, brokenFonts = false, stalledWorker = false, reduced = true, hiddenMs = 0, sceneDelay}) {
  const directory = path.join(output, name)
  await mkdir(directory, {recursive: true})
  browser = await launchStartupBrowser({capture, gpu})
  const page = await browser.newPage(), errors = [], requests = [], frames = []
  const controls={entryDelayed:0,sceneDelayed:0,sceneRequestedMs:NaN,sceneArrivedMs:NaN,workerDelayed:0,workerStalled:0,fontsDelayed:0,fontsFailed:0,hiddenThroughDeadline:false}
  const sceneEntry=sceneChunks.find(chunk=>chunk.source===scenes[scene].entry).file
  await setChromeViewport(page, {width, height})
  await page.emulateMediaFeatures([{name: 'prefers-reduced-motion', value: reduced ? 'reduce' : 'no-preference'}])
  await page.setCacheEnabled(false)
  await page.setRequestInterception(true)
  page.on('pageerror', error => errors.push(String(error)))
  // Hiding navigator.gpu is a browser without WebGPU; Three then tries the disabled WebGL 2.
  if (!gpu) await page.evaluateOnNewDocument(() => Object.defineProperty(Navigator.prototype, 'gpu', {get: () => undefined}))
  page.on('request', request => routeRequest(request, requests, controls, {origin: url, early, fontDelay, brokenFonts, stalledWorker, sceneDelay, sceneEntry}))
  await page.evaluateOnNewDocument(({early, bits, cell}) => {
    window.__startup = []
    window.__frame = 0
    let previous = '', forced = false, cells = null
    // The stamp also keeps a static fallback page producing screencast frames.
    // It sits outside the scene and all sampled regions.
    function stampFrame() {
      if (!cells && document.body) {
        cells = Array.from({length: bits + 2}, (_, index) => {
          const element = document.createElement('i')
          element.style.cssText = `position:fixed;left:${index * cell}px;top:0;width:${cell}px;height:${cell}px;z-index:2147483647;pointer-events:none`
          element.setAttribute('aria-hidden', 'true')
          document.body.append(element)
          return element
        })
        cells[0].style.background = '#fff'
        cells[1].style.background = '#000'
      }
      window.__frame++
      if (cells) for (let bit = 0; bit < bits; bit++) cells[bit + 2].style.background = (window.__frame >> bit) & 1 ? '#fff' : '#000'
    }
    function sample() {
      stampFrame()
      const page = document.querySelector('.light-page')
      const content = document.querySelector('#root h1, #root .postcard-hero-holder')
      if (early && content && !forced) {
        forced = true
        window.__forcedReady = page?.dataset.pageReady !== 'true'
        document.documentElement.dataset.pageReady = 'true'
      }
      const rect = selector => document.querySelector('#root ' + selector)?.getBoundingClientRect().toJSON()
      const state = {
        content: !!content,
        announced: document.documentElement.dataset.pageReady === 'true',
        ready: page?.dataset.pageReady === 'true',
        lit: page?.dataset.lit === 'true',
        headline: !!document.querySelector('[data-headline-ready]'),
        fonts: document.fonts.status, heading: rect('h1'), card: rect('.postcard-hero-holder'),
      }
      const value = JSON.stringify(state)
      if (value !== previous) { window.__startup.push({time: performance.now(), frame: window.__frame, ...state}); previous = value }
      if (!window.__stopStartup) requestAnimationFrame(sample)
    }
    requestAnimationFrame(sample)
  }, {early, bits: STAMP_BITS, cell: STAMP_CELL})
  const client = await page.createCDPSession()
  client.on('Page.screencastFrame', event => {
    frames.push({time: event.metadata.timestamp * 1000, data: event.data, width: event.metadata.deviceWidth, height: event.metadata.deviceHeight})
    void client.send('Page.screencastFrameAck', {sessionId: event.sessionId}).catch(() => {})
  })
  await client.send('Page.startScreencast', {format: 'jpeg', quality: 95, maxWidth: width, maxHeight: height, everyNthFrame: 1})
  // A second tab in front hides the page while it loads.
  const cover = hiddenMs ? await browser.newPage() : null
  await cover?.bringToFront()
  await page.goto(startupSceneUrl(url, scene, capture), {waitUntil: 'load'})
  if (cover) {
    const hiddenAtLoad = await page.evaluate(() => document.visibilityState === 'hidden')
    await delay(hiddenMs)
    controls.hiddenThroughDeadline = hiddenAtLoad && await page.evaluate(() => document.visibilityState === 'hidden')
    await page.bringToFront()
  }
  await page.waitForFunction(() => document.querySelector('.light-page')?.dataset.pageReady === 'true')
  // Observe after completion: a late worker result must not change visible shadows.
  await delay(1200)
  await client.send('Page.stopScreencast')
  await page.screenshot({path: path.join(directory, 'ready.png')})
  const [timing, content] = await Promise.all([
    page.evaluate(([sceneEntry, files]) => {
      window.__stopStartup = true
      const resource = file => performance.getEntriesByType('resource').find(entry => new URL(entry.name).pathname === file)
      return {sceneRequestedMs: resource(sceneEntry)?.startTime ?? NaN, sceneArrivedMs: Math.max(...files.map(file => resource(file)?.responseEnd ?? NaN)), origin: performance.timeOrigin, paint: performance.getEntriesByName('first-paint')[0].startTime, states: window.__startup, lastFrame: window.__frame, forcedReady: window.__forcedReady === true, width: innerWidth}
    }, [sceneEntry, sceneFiles(manifest, scenes[scene].entry, 'src/ThreeRoomStage.tsx')]),
    page.evaluate(() => {
      const button = document.querySelector('.postcard-hero-row button')
      return {
        capture: 'drawElementImage' in CanvasRenderingContext2D.prototype,
        colour: getComputedStyle(document.querySelector('#root .light-headline-shaders') ?? document.body).color,
        overflow: document.querySelector('.light-page').scrollWidth > document.querySelector('.light-page').clientWidth,
        button: button?.getBoundingClientRect().toJSON(),
        buttonShadow: button ? getComputedStyle(button).boxShadow : null,
        lit: document.querySelector('.light-page').dataset.lit === 'true',
      }
    }),
  ])
  Object.assign(controls, {sceneRequestedMs: timing.sceneRequestedMs, sceneArrivedMs: timing.sceneArrivedMs})
  const scripts = [...new Set(requests.filter(request => request.startsWith('/assets/') && request.endsWith('.js')))]
  const scriptBytes = (await Promise.all(scripts.map(script => readFile(path.join(root, 'dist', script))))).reduce((sum, file) => sum + file.length, 0)
  const visible = frames.filter(frame => frame.time >= timing.origin + timing.paint)
  assert.ok(visible.length>1&&visible.every(frame=>Number.isFinite(frame.time)),'The recorder must deliver timestamped compositor frames')
  await Promise.all(visible.map((frame, index) => writeFile(path.join(directory, `frame-${String(index).padStart(3, '0')}.jpg`), Buffer.from(frame.data, 'base64'))))
  const {pixels, stamps} = await page.evaluate(async ({frames, timing, region, bits, cell}) => {
    const decode = async (data, type) => {
      const bitmap = await createImageBitmap(new Blob([Uint8Array.from(atob(data), c => c.charCodeAt(0))], {type}))
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height), ctx = canvas.getContext('2d')
      ctx.drawImage(bitmap, 0, 0); bitmap.close()
      return ctx.getImageData(0, 0, canvas.width, canvas.height)
    }
    const last = frames.at(-1)
    const final = await decode(last.data, 'image/jpeg')
    const read = (image, x, y, width) => {
      const scale = image.width / width
      const i = (Math.floor(y * scale) * image.width + Math.floor(x * scale)) * 4
      return image.data.slice(i, i + 3)
    }
    const luminance = (image, x, y, width) => { const [r, g, b] = read(image, x, y, width); return (r + g + b) / 3 }
    const stampOf = (image, width) => {
      const centre = index => [index * cell + cell / 2, cell / 2]
      if (luminance(image, ...centre(0), width) < 192 || luminance(image, ...centre(1), width) > 64) return null
      let value = 0
      for (let bit = 0; bit < bits; bit++) if (luminance(image, ...centre(bit + 2), width) > 128) value |= 1 << bit
      return value
    }
    const metrics = [], stamps = []
    for (const frame of frames) {
      const image = await decode(frame.data, 'image/jpeg')
      const stamp = stampOf(image, frame.width)
      stamps.push(stamp)
      if (stamp === null) continue
      const state = timing.states.findLast(state => state.frame <= stamp)
      if (!state?.content || !state.announced) continue
      let difference = 0, count = 0
      // A headed phone viewport can extend below Chrome's physical window.
      for (let y = Math.max(0, region.top); y < Math.min(region.bottom, image.height * frame.width / image.width); y += 2) {
        for (let x = Math.max(0, region.left); x < Math.min(timing.width, region.right); x += 2) {
          const a = read(image, x, y, frame.width), b = read(final, x, y, last.width)
          for (let channel = 0; channel < 3; channel++) { difference += Math.abs(a[channel] - b[channel]); count++ }
        }
      }
      metrics.push({frame: stamp, time: frame.time - timing.origin, error: difference / count / 255})
    }
    return {pixels: metrics, stamps}
  }, {frames: visible, timing, region: shadowRegion(scene, timing.states.findLast(state => state.content), content, width < 800), bits: STAMP_BITS, cell: STAMP_CELL})
  const firstStamped = stamps.findIndex(stamp => stamp !== null)
  assert.ok(firstStamped >= 0 && stamps.slice(firstStamped).every(stamp => stamp !== null && stamp <= timing.lastFrame), 'Every recorded frame after the stamp appears must carry a sampled page frame number')
  const maximumShadowChange = Math.max(...pixels.map(frame => frame.error))
  const result = {name, scene, content, scripts, scriptBytes, states: timing.states, pixels, maximumShadowChange, controls:{...controls,forcedReady:timing.forcedReady}, imageViewport: visible.at(-1)?.width, errors}
  await writeFile(path.join(directory, 'results.json'), JSON.stringify(result, null, 2))
  assertOpening(result, {scene, early, reduced, capture, gpu, stalledWorker, fontDelay, brokenFonts, hiddenMs, sceneDelay})
  console.log(JSON.stringify({name, readyMs: timing.states.find(state => state.announced).time, maximumShadowChange, frames: pixels.length, scriptBytes}))
  results.push(result)
  await client.detach(); await browser.close(); browser = null
}

// Light: the headline and the shadows it casts around itself. Postcard: the
// action button's cast shadow on desktop, the card's own shadow on a phone.
function shadowRegion(scene, state, content, mobile) {
  if (scene === 'light') {
    const box = state.heading
    return {left: box.left - 24, right: box.right + 24, top: box.top - 24, bottom: box.bottom + 48}
  }
  const box = mobile ? state.card : content.button, margin = mobile ? 10 : 80
  return {left: box.left - margin, right: box.right + margin, top: box.bottom + (mobile ? 3 : 8), bottom: box.bottom + (mobile ? 17 : 88)}
}

try {
  for (const scenario of cases) if (!selected || selected.includes(scenario.name)) await measure(scenario)
  assert.ok(results.length>0,'At least one case must produce evidence')
  await writeFile(path.join(output, 'results.json'), JSON.stringify(results, null, 2))
} finally {
  await browser?.close()
  await new Promise(resolve => server.httpServer.close(resolve))
}
