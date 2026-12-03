// Local public /gpu check for retained video, trusted page input, and the first scene frame.
import assert from 'node:assert/strict'
import path from 'node:path'
import puppeteer from 'puppeteer-core'
import { createServer } from 'vite'
import { requireChrome } from '../findChrome.mjs'
import { requirePageFrameSpan } from '../screencastCoverage.ts'
import { createScreencastRecorder, scoreScreencast } from '../screencastRecording.ts'
import { WEBGPU_CHROME_ARGS } from '../webgpuChrome.mjs'
import { installPresenterLog } from './presenterLog.ts'
import { checkCanceledVideoPreparation } from './canceledVideoPreparation.mjs'

const server = await createServer({
  root: path.resolve(import.meta.dirname, '../..'),
  configFile: false,
  logLevel: 'warn',
  esbuild: { jsx: 'automatic' },
  server: { host: '127.0.0.1', port: 0 },
  plugins: [{
    name: 'held-input-fixture',
    configureServer(vite) {
      vite.middlewares.use('/held-input', (_req, res) => {
        res.setHeader('Content-Type', 'text/html; charset=utf-8')
        res.end('<!doctype html><div id="root"></div><script type="module" src="/instruments/gpu-flight-handoff/heldInputFixture.tsx"></script>')
      })
    },
  }],
})
await server.listen()
const browser = await puppeteer.launch({
  executablePath: requireChrome(),
  headless: true,
  args: [...WEBGPU_CHROME_ARGS, '--enable-features=CanvasDrawElement', '--autoplay-policy=no-user-gesture-required'],
})

async function request(page, intoScene) {
  await page.evaluate(next => window.handoffInputProof.request(next), intoScene)
  await page.waitForSelector(`[data-requested="${intoScene}"]`)
}

async function stepUntilPresented(page, target) {
  await page.waitForFunction(target => {
    const proof = window.handoffInputProof
    proof.step()
    return proof.presentations.at(-1) === target
  }, { timeout: 8_000 }, target)
}

async function expectOriginalClick(page, point) {
  assert.ok(await page.evaluate(({ x, y }) => document.elementFromPoint(x, y) === window.originalButton, point))
  const before = await page.evaluate(() => window.handoffInputProof.clicks.length)
  await page.mouse.click(point.x, point.y)
  const delivered = await page.evaluate(before => window.handoffInputProof.clicks.slice(before).map(({ node, trusted }) => ({
    original: node === window.originalButton, trusted,
  })), before)
  assert.deepEqual(delivered, [{ original: true, trusted: true }])
}

function videoRaster(_reference, box) {
  return {
    inspect(image) {
      const scaleX = image.width / innerWidth
      const scaleY = image.height / innerHeight
      const x = Math.round((box.x + box.width / 4) * scaleX)
      const y = Math.round((box.y + box.height / 4) * scaleY)
      const width = Math.round(box.width / 2 * scaleX)
      const height = Math.round(box.height / 2 * scaleY)
      const pixels = image.ctx.getImageData(x, y, width, height).data
      const sample = []
      for (let row = 1; row < height; row += 4) {
        for (let col = 1; col < width; col += 4) {
          const offset = (row * width + col) * 4
          sample.push(pixels[offset], pixels[offset + 1], pixels[offset + 2])
        }
      }
      return sample
    },
    summarize() { return null },
  }
}

function distance(a, b) {
  assert.equal(a.length, b.length)
  return a.reduce((sum, value, index) => sum + Math.abs(value - b[index]), 0) / a.length
}

function solidControl(reference) {
  const median = [0, 1, 2].map(channel => {
    const ordered = reference.filter((_, index) => index % 3 === channel).sort((a, b) => a - b)
    return ordered[Math.floor(ordered.length / 2)]
  })
  return reference.map((_, index) => median[index % 3])
}

async function checkFormOwnership(page, scenario) {
  const read = () => page.evaluate(() => ({
    original: document.getElementById('form-control') === window.originalControl,
    checked: window.originalControl.checked,
    outsideChecked: document.getElementById('outside-radio').checked,
    owner: window.originalControl.form?.id ?? null,
    value: window.originalControl.value,
    submitted: new FormData(document.getElementById('outside-form')).getAll('answer'),
    onPage: document.querySelector('[data-gpu-page-slot]').contains(window.originalControl),
    sources: window.handoffInputProof.sources(),
    presentations: window.handoffInputProof.presentations,
  }))
  await page.evaluate(() => { window.originalControl = document.getElementById('form-control') })
  const before = await read()
  assert.equal(before.sources, 0)
  await request(page, true)

  if (scenario === 'native-radio' || scenario === 'external-form') {
    await page.evaluate(() => window.handoffInputProof.step())
    const after = await read()
    assert.deepEqual(after, before, `${scenario} must remain live on the page without cloning or changing form state`)
    if (scenario === 'native-radio') {
      assert.equal(before.checked, true)
      await page.click('#outside-radio')
      assert.equal((await read()).checked, false)
      await page.click('#form-control')
      assert.equal((await read()).checked, true)
      assert.equal((await read()).outsideChecked, false)
    } else {
      assert.equal(before.owner, 'outside-form')
      assert.deepEqual(after.submitted, [before.value])
    }
    return
  }

  if (scenario === 'form-mutations') {
    await page.waitForFunction(() => window.handoffInputProof.sources() === 1)
    await page.evaluate(() => { window.originalControl.name = 'shared-choice' })
    await page.waitForFunction(() => window.handoffInputProof.sources() === 0, { timeout: 4_000 })
    assert.deepEqual(await read(), before, 'Naming a radio during warm-up must drop the clone and preserve the original')
    await page.evaluate(() => { window.originalControl.removeAttribute('name') })
    await stepUntilPresented(page, 'scene')
    await page.evaluate(() => {
      const control = document.createElement('input')
      control.id = 'external-control'
      control.setAttribute('form', 'outside-form')
      control.name = 'answer'
      control.value = 'Added while in the scene'
      window.originalControl.after(control)
      window.addedControl = control
    })
    await stepUntilPresented(page, 'page')
    assert.equal((await read()).sources, 0)
    assert.equal((await read()).onPage, true)
    assert.equal((await read()).checked, true)
    assert.equal(await page.$eval('#external-control', control => control === window.addedControl && control.form?.id === 'outside-form'), true)
    assert.deepEqual((await read()).submitted, ['Added while in the scene'])
    return
  }

  await stepUntilPresented(page, 'scene')
  const scene = await read()
  assert.equal(scene.onPage, false)
  assert.equal(scene.original, true)
  assert.equal(scene.checked, true)
  assert.equal(scene.owner, 'contained-form')
  await page.click('#outside-radio')
  assert.equal((await read()).checked, true)
  await request(page, false)
  await stepUntilPresented(page, 'page')
  await page.click('#form-peer')
  const returned = await read()
  assert.equal(returned.original, true)
  assert.equal(returned.checked, false)
  assert.equal(returned.outsideChecked, true)
  assert.equal(returned.owner, 'contained-form')
  assert.equal(returned.sources, 0)
}

async function checkFirstVideoFrame(page, scenario) {
  let box = await page.evaluate(() => {
    window.originalFilm.pause()
    return window.originalFilm.getBoundingClientRect().toJSON()
  })
  const recording = await createScreencastRecorder(page, { format: 'png', everyNthFrame: 1 })
  try {
    await recording.start()
    await page.evaluate(installPresenterLog, '[data-gpu-page-slot]')
    await page.waitForFunction(() => window.__flightPresenters.first('page') !== null)
    await request(page, true)
    let beforeResize = null
    if (scenario === 'video-resize') {
      await page.waitForFunction(() => {
        const proof = window.handoffInputProof
        if (proof.sources() > 0) proof.step()
        return proof.phase === 'lifting' && proof.encoded !== null
      })
      const resized = await page.evaluate(() => {
        const before = window.handoffInputProof.encoded
        Object.assign(window.originalFilm.style, { width: '240px', height: '135px' })
        return { before, box: window.originalFilm.getBoundingClientRect().toJSON() }
      })
      beforeResize = resized.before
      box = resized.box
    }
    await stepUntilPresented(page, 'scene')
    await page.waitForFunction(() => window.handoffInputProof.paints() > window.handoffInputProof.paintsAtScene)
    await page.evaluate(() => window.handoffInputProof.step())
    const first = await page.evaluate(() => window.__flightPresenters.first('canvas'))
    assert.ok(Number.isInteger(first), 'the first canvas presentation must have a page-frame identity')
    const throughPageFrame = await page.evaluate(() => window.__screencastClock.current() + 2)
    const images = await recording.stop({ throughPageFrame, timeoutMs: 3_000 })
    assert.equal(images.collectionEnd.reached, true)
    await page.evaluate(() => window.__flightPresenters.stop())
    const captures = await scoreScreencast(page, images, { context: box, createScorer: videoRaster })
    const rows = captures.rows
    requirePageFrameSpan(rows.map(row => row.pageFrame), first - 1, first)
    const initial = rows.find(row => row.pageFrame === first)?.value
    const nativePage = rows.find(row => row.pageFrame === first - 1)?.value
    const nativeScene = rows.at(-1)?.value
    assert.ok(initial?.length && nativePage?.length && nativeScene?.length)
    const blankError = distance(nativeScene, solidControl(nativeScene))
    assert.ok(blankError >= 8, 'the paused video reference must contain visible detail')
    const initialError = distance(initial, nativeScene)
    assert.ok(initialError < blankError / 2, `first video scene frame error ${initialError} versus blank control ${blankError}`)
    const timing = await page.evaluate(() => {
      const { firstSceneMs, warmCpuMs, encoded } = window.handoffInputProof
      const { videoWidth, videoHeight } = window.originalFilm
      return { firstSceneMs, warmCpuMs, encoded, intrinsic: [videoWidth, videoHeight] }
    })
    assert.ok(timing.firstSceneMs > 0 && timing.warmCpuMs.length > 0, 'warm-up timing samples are required')
    assert.ok(timing.encoded, 'the encoded dimensions must come from the actual prepared picture')
    const [width, height] = timing.encoded
    const [intrinsicWidth, intrinsicHeight] = timing.intrinsic
    assert.equal(width * intrinsicHeight, height * intrinsicWidth, 'the prepared picture must have the exact intrinsic aspect ratio')
    if (scenario === 'video-none') assert.deepEqual(timing.encoded, timing.intrinsic)
    else assert.ok(width < intrinsicWidth && height < intrinsicHeight, 'the fit should use a smaller preparation picture')
    if (scenario === 'video-cover') assert.ok(width >= box.width && height >= box.height, 'cover must have pixels for both painted axes')
    if (scenario === 'video-density') assert.ok(width >= box.width * 2 && height >= box.height * 2, 'density 2 must cover both painted axes')
    if (beforeResize) assert.ok(width > beforeResize[0] && height > beforeResize[1], 'the lift must replace the earlier, smaller bitmap')
    console.log(JSON.stringify({ first, initialError, blankError, nativePageError: distance(nativePage, nativeScene), beforeResize, ...timing }))
  } finally {
    await recording.dispose()
  }
}

try {
  const { port } = server.httpServer.address()
  const formScenarios = ['native-radio', 'external-form', 'contained-form', 'form-mutations']
  const videoPixelScenarios = ['video-pixels', 'video-cover', 'video-none', 'video-density', 'video-resize']
  const allScenarios = [
    'iframe', 'video-input', 'video-cancel', ...videoPixelScenarios, 'video-controls', 'cors', 'snapdom', 'unavailable', 'offscreen',
    ...formScenarios,
  ]
  const scenarios = process.argv.length > 2 ? process.argv.slice(2) : allScenarios
  for (const scenario of scenarios) {
    assert.ok(allScenarios.includes(scenario), `Unknown held-input scenario: ${scenario}`)
    const checksVideoPixels = videoPixelScenarios.includes(scenario)
    const retainsPage = scenario !== 'video-input' && scenario !== 'video-cancel' && !checksVideoPixels
    const page = await browser.newPage()
    const errors = []
    const optionalChunk = []
    const mediaRequests = []
    const fixture = new URL(`http://127.0.0.1:${port}/held-input`)
    fixture.searchParams.set('kind', scenario)
    const configuredClip = process.env.HELD_INPUT_VIDEO_URL
    const replayClip = scenario === 'video-pixels' && configuredClip ? new URL(configuredClip, fixture) : null
    if (replayClip) {
      assert.ok(replayClip.origin === fixture.origin && replayClip.protocol === fixture.protocol,
        'HELD_INPUT_VIDEO_URL must identify a local Vite fixture')
      fixture.searchParams.set('clip', `${replayClip.pathname}${replayClip.search}`)
    }
    page.on('pageerror', error => errors.push(String(error)))
    page.on('request', request => {
      const { pathname } = new URL(request.url())
      if (pathname.endsWith('/surfaceVideoSnapshot.ts')) optionalChunk.push(request.url())
      if (replayClip ? pathname === replayClip.pathname : pathname.endsWith('/film.mp4')) mediaRequests.push(request.url())
    })
    if (scenario === 'unavailable') {
      await page.evaluateOnNewDocument(() => Object.defineProperty(navigator, 'gpu', { value: undefined }))
    }
    await page.setCacheEnabled(false)
    await page.setViewport({ width: 640, height: 420, deviceScaleFactor: 1 })
    try {
      await page.goto(fixture.href, { waitUntil: 'load' })
      await page.waitForSelector('#target')
      if (scenario !== 'unavailable') await page.waitForFunction(() => window.handoffInputProof?.ready)
      assert.equal(await page.evaluate(() => 'drawElementImage' in CanvasRenderingContext2D.prototype), true)
      if (formScenarios.includes(scenario)) {
        await checkFormOwnership(page, scenario)
        assert.deepEqual(errors, [])
        console.log(`${scenario} passed`)
        continue
      }
      if (scenario !== 'iframe') await page.waitForFunction(() => document.getElementById('film').readyState >= 2)
      if (!retainsPage) await page.waitForFunction(() => {
        const film = document.getElementById('film')
        return film.currentTime > 0.15 && film.buffered.length > 0 && film.buffered.end(0) >= film.duration - 0.01
      })
      const requestsBeforeLift = mediaRequests.length
      const initial = await page.evaluate(() => {
        window.originalButton = document.getElementById('target')
        window.originalNote = document.getElementById('note')
        window.originalFilm = document.getElementById('film')
        const { x, y, width, height } = window.originalButton.getBoundingClientRect()
        return { point: { x: x + width / 2, y: y + height / 2 }, sources: window.handoffInputProof.sources() }
      })
      assert.equal(initial.sources, 0)
      await expectOriginalClick(page, initial.point)
      if (retainsPage) {
        const originCheck = scenario === 'cors' ? page.waitForResponse(response => new URL(response.url()).pathname.endsWith('/surfaceVideoSnapshot.ts')) : null
        await request(page, true)
        await originCheck
        const activity = await page.evaluate(async () => {
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
          const proof = window.handoffInputProof
          proof.step()
          return {
            sources: proof.sources(),
            originalOnPage: document.querySelector('[data-gpu-page-slot]').contains(window.originalButton),
          }
        })
        assert.deepEqual(activity, { sources: 0, originalOnPage: true }, scenario)
        assert.equal(optionalChunk.length, Number(scenario === 'cors'), `${scenario} fetched unexpected media preparation code`)
        if (scenario !== 'offscreen') await expectOriginalClick(page, initial.point)
      } else if (checksVideoPixels) {
        await checkFirstVideoFrame(page, scenario)
      } else if (scenario === 'video-cancel') {
        await checkCanceledVideoPreparation(page, { request, stepUntilPresented })
        console.log('video-cancel passed')
      } else {
        await page.evaluate(() => {
          window.originalNote.focus()
          window.originalNote.setSelectionRange(2, 7)
          window.mediaEvents = []
          for (const type of ['loadstart', 'emptied', 'seeking', 'pause']) {
            window.originalFilm.addEventListener(type, () => window.mediaEvents.push(type))
          }
        })
        await request(page, true)
        await page.waitForFunction(() => {
          const proof = window.handoffInputProof
          if (proof.sources() > 0) proof.step()
          return proof.phase !== null
        }, { timeout: 8_000 })
        const held = await page.evaluate(() => ({
          phase: window.handoffInputProof.phase,
          originalOnPage: document.querySelector('[data-gpu-page-slot]').contains(window.originalButton),
          focus: document.activeElement === window.originalNote,
          selection: [window.originalNote.selectionStart, window.originalNote.selectionEnd],
        }))
        assert.deepEqual(held, { phase: 'lifting', originalOnPage: true, focus: true, selection: [2, 7] })
        await expectOriginalClick(page, initial.point)
        await page.evaluate(() => window.originalNote.focus())
        await stepUntilPresented(page, 'scene')
        await page.evaluate(() => { window.originalFilm.controls = true })
        await stepUntilPresented(page, 'page')
        const returned = await page.evaluate(() => {
          const film = document.getElementById('film')
          return {
            video: film === window.originalFilm && film.controls && !film.paused && !film.closest('canvas'),
            mediaEvents: window.mediaEvents,
            focus: document.activeElement === window.originalNote,
            selection: [window.originalNote.selectionStart, window.originalNote.selectionEnd],
            sources: window.handoffInputProof.sources(),
          }
        })
        assert.deepEqual(returned, { video: true, mediaEvents: [], focus: true, selection: [2, 7], sources: 0 })
        await expectOriginalClick(page, initial.point)
      }
      if (!retainsPage) {
        assert.equal(optionalChunk.length, 1, 'the accelerated scene must request the video snapshot module')
        assert.equal(mediaRequests.length, requestsBeforeLift, 'preparing the video must not request the fully buffered movie again')
      }
      assert.deepEqual(errors, [])
    } finally {
      await page.close()
    }
  }
} finally {
  await browser.close()
  await server.close()
}
