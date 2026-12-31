// Local public /gpu check for per-Surface diagnostics and renderer-independent observation.
import assert from 'node:assert/strict'
import path from 'node:path'
import { createServer } from '../checkServer.mjs'
import { launchChrome, requireChrome } from '../findChrome.mjs'
import { WEBGPU_CHROME_ARGS } from '../webgpuChrome.mjs'

const server = await createServer({
  root: path.resolve(import.meta.dirname, '../..'),
  configFile: false,
  logLevel: 'warn',
  esbuild: { jsx: 'automatic' },
  server: { host: '127.0.0.1', port: 0 },
  plugins: [{
    name: 'surface-status-fixture',
    configureServer(vite) {
      vite.middlewares.use('/surface-status', (req, res) => {
        const kind = new URL(req.url ?? '/', 'http://fixture').searchParams.get('kind') ?? ''
        const fixture = kind.startsWith('root-') ? 'surfaceStatusRootFixture.tsx' : 'surfaceStatusFixture.tsx'
        res.setHeader('Content-Type', 'text/html; charset=utf-8')
        res.end(`<!doctype html><div id="root"></div><script type="module" src="/instruments/gpu-flight-handoff/${fixture}"></script>`)
      })
    },
  }],
})
await server.listen()
const browser = await launchChrome({
  executablePath: requireChrome(),
  headless: true,
  args: [...WEBGPU_CHROME_ARGS, '--enable-features=CanvasDrawElement', '--autoplay-policy=no-user-gesture-required'],
})

// The status both entries report has these eight fields (decisions.md #117).
const STATUS_FIELDS = ['copyBehind', 'engine', 'isTransitioning', 'presentation', 'reason', 'requestedInScene', 'sceneReady', 'supported', 'waitingFor']
// The fields a scenario pins; sceneReady, isTransitioning, copyBehind and engine follow timing and the installed engine.
const facts = ({ requestedInScene, presentation, supported, reason, waitingFor }) => ({ requestedInScene, presentation, supported, reason, waitingFor })
const status = (requestedInScene, presentation, { reason = null, waitingFor = null } = {}) =>
  ({ requestedInScene, presentation, supported: reason === null, reason, waitingFor })

// Consecutive statuses that differ only in the unpinned fields read as one step.
const factSteps = statuses => statuses.map(facts).filter((step, index, steps) => index === 0 || JSON.stringify(step) !== JSON.stringify(steps[index - 1]))

function assertStatusShape(statuses) {
  for (const observed of statuses) assert.deepEqual(Object.keys(observed).sort(), STATUS_FIELDS)
}

async function request(page, intoScene) {
  await page.evaluate(next => window.surfaceStatusProof.request(next), intoScene)
  await page.waitForSelector(`[data-requested="${intoScene}"]`)
}

async function checkSurfaceStatus(page) {
  const current = () => page.evaluate(() => window.observedSurfaceStatus)
  await page.waitForFunction(() => window.observedSurfaceStatus.form.length > 0 && window.observedSurfaceStatus.sourceOnly.length > 0)
  const initial = await current()
  assert.deepEqual(initial.form.map(facts), [status(false, 'page')])
  assert.deepEqual(initial.sourceOnly.map(facts), [status(false, null)])
  await request(page, true)
  await page.waitForFunction(() => {
    const status = window.observedSurfaceStatus
    return status.form.at(-1)?.reason === 'form-explicit-association' && status.video.at(-1)?.reason === 'video-controls' &&
      status.missing.at(-1)?.waitingFor === 'canvas-missing' && status.offscreen.at(-1)?.waitingFor === 'offscreen'
  })
  const refused = await current()
  for (const name of ['form', 'video', 'missing', 'offscreen']) {
    assert.equal(refused[name].at(-1).presentation, 'page')
    const code = (refused[name].at(-1).reason ?? refused[name].at(-1).waitingFor)
    assert.ok(await page.evaluate(code => window.surfaceStatusProof.format(code).length > 0, code))
  }
  assert.deepEqual(refused.legacy, [])
  assert.ok(await page.evaluate(() => {
    const { form, video } = window.observedSurfaceStatus
    return [...form, ...video].every(status => Object.isFrozen(status))
  }))
  const sources = await page.evaluate(() => {
    const proof = window.surfaceStatusProof
    proof.step()
    proof.step()
    return proof.sources()
  })
  assert.equal(sources, 0)
  assert.deepEqual(await current(), refused, 'idle steps must not emit duplicate status')

  await page.$eval('#target', input => {
    input.removeAttribute('form')
    input.type = 'radio'
    input.name = 'status-choice'
  })
  await page.waitForFunction(() => window.observedSurfaceStatus.form.at(-1)?.reason === 'form-unowned-radio')
  assert.equal((await current()).form.at(-1).presentation, 'page')
  await page.$eval('#target', input => { input.type = 'text' })
  await page.waitForFunction(() => window.observedSurfaceStatus.form.at(-1)?.waitingFor === 'preparing')
  const preparing = await current()
  assert.equal(preparing.form.at(-1).presentation, 'page')
  assert.deepEqual(preparing.legacy, [])
  await page.waitForFunction(() => {
    window.surfaceStatusProof.step()
    return window.observedSurfaceStatus.form.at(-1)?.presentation === 'scene'
  })
  const scene = await current()
  assert.deepEqual(facts(scene.form.at(-1)), status(true, 'scene'))
  assert.deepEqual(scene.legacy, ['scene'])
  assert.deepEqual(scene.video, refused.video)
  await page.$eval('#target', input => input.setAttribute('form', 'form-owner'))
  await page.waitForFunction(() => {
    window.surfaceStatusProof.step()
    return window.observedSurfaceStatus.form.at(-1)?.reason === 'form-explicit-association'
  })
  const native = await current()
  assert.equal(native.form.at(-1).presentation, 'page')
  assert.deepEqual(native.legacy, ['scene', 'page'])
  assert.equal(await page.evaluate(() => window.surfaceStatusProof.sources()), 0)
  assertStatusShape([...native.form, ...native.video, ...native.missing, ...native.offscreen, ...native.sourceOnly])

  // A Surface with no page slot reports one presentation through status and
  // onPresentationChange: null until the scene draws it, and null again once
  // it leaves the scene.
  assert.equal(native.sceneOnly.at(-1).presentation, null)
  assert.deepEqual(native.sceneOnlyLegacy, [])
  await page.evaluate(() => window.surfaceStatusProof.requestSceneOnly(true))
  await page.waitForFunction(() => {
    window.surfaceStatusProof.step()
    return window.observedSurfaceStatus.sceneOnly.at(-1)?.presentation === 'scene'
  })
  await page.evaluate(() => window.surfaceStatusProof.requestSceneOnly(false))
  const left = await page.waitForFunction(() => {
    window.surfaceStatusProof.step()
    const { sceneOnly, sceneOnlyLegacy } = window.observedSurfaceStatus
    return sceneOnly.at(-1)?.presentation === null && sceneOnlyLegacy.length >= 2
  }, { timeout: 5_000 }).then(() => true, () => false)
  const sceneOnly = await current()
  assert.ok(left, `the scene-only Surface did not leave the scene: ${JSON.stringify(sceneOnly.sceneOnly.map(facts))}`)
  assert.deepEqual(sceneOnly.sceneOnlyLegacy, ['scene', null])
  assert.deepEqual(sceneOnly.sceneOnly.map(observed => observed.presentation).filter((value, index, all) => index === 0 || value !== all[index - 1]), [null, 'scene', null])
}

async function checkStatusEdges(page, scenario) {
  const throws = scenario === 'surface-status-throw'
  if (throws) {
    await page.waitForFunction(() => window.observedStatusEdges.bad.at(-1)?.waitingFor === 'canvas-missing')
    await request(page, true)
  }
  const refusal = throws ? 'form-explicit-association' : 'material-unavailable'
  await page.waitForFunction(code => window.observedStatusEdges.bad.at(-1)?.reason === code, {}, refusal)
  await page.waitForFunction(() => {
    window.surfaceStatusProof.step()
    return window.observedStatusEdges.good.at(-1)?.presentation === 'scene'
  })
  const before = await page.evaluate(() => window.observedStatusEdges.bad.at(-1))
  assert.equal(before.presentation, 'page')
  assert.equal(before.reason, refusal)
  // A refused Surface's lift ends: it stays on the page and is no longer transitioning (decisions.md #111).
  const settled = await page.waitForFunction(() => {
    window.surfaceStatusProof.step()
    return window.observedStatusEdges.bad.at(-1)?.isTransitioning === false
  }, { timeout: 5_000 }).then(() => true, () => false)
  assert.ok(settled, `the Surface refused with ${refusal} still reports isTransitioning after 5 s`)
  if (throws) return

  await request(page, true)
  await page.waitForFunction(() => window.observedStatusEdges.bad.at(-1)?.waitingFor === 'preparing')
  await page.waitForFunction(() => {
    window.surfaceStatusProof.step()
    return window.observedStatusEdges.bad.at(-1)?.presentation === 'scene'
  })
  const recovered = await page.evaluate(() => window.observedStatusEdges.bad.at(-1))
  assert.deepEqual(facts(recovered), status(true, 'scene'))
  assertStatusShape(await page.evaluate(() => [...window.observedStatusEdges.bad, ...window.observedStatusEdges.good]))
}

async function holdRendererChunk(page) {
  await page.setRequestInterception(true)
  const held = Promise.withResolvers()
  page.on('request', request => {
    if (new URL(request.url()).pathname.endsWith('/gpuEngine.ts')) held.resolve(request)
    else void request.continue()
  })
  return held
}

async function checkStartupStatus(page, held) {
  const rawStatus = () => page.evaluate(() => window.observedStartup)
  const rendererRequest = await Promise.race([
    held.promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error('The renderer chunk was never requested')), 8_000).unref()),
  ])
  await page.waitForFunction(() => window.observedStartup.inherited.length > 0)
  const preparing = status(true, 'page', { waitingFor: 'preparing' })
  const raw = async () => {
    const observed = await rawStatus()
    assertStatusShape([...observed.first, ...observed.replacement, ...observed.inherited])
    return { first: observed.first.map(facts), replacement: observed.replacement.map(facts), inherited: observed.inherited.map(facts) }
  }
  const unobserved = await raw()
  assert.deepEqual(unobserved, { first: [], replacement: [], inherited: [preparing] },
    'a Surface that inherits its mounting canvas must report preparation without a missing-canvas status')
  await request(page, true)
  await page.waitForFunction(() => window.observedStartup.first.at(-1)?.waitingFor === 'preparing')
  const initial = await raw()
  assert.deepEqual(initial.first, [preparing])
  await page.focus('#target')
  await page.keyboard.type('Native while waiting')
  assert.equal(await page.$eval('#target', input => input.value), 'Native while waiting')
  await page.evaluate(() => window.surfaceStatusProof.replace())
  await page.waitForSelector('[data-replacement="true"]')
  assert.deepEqual(await raw(), initial, 'replacing the callback must not replay an unchanged status')

  await rendererRequest.abort('failed')
  await page.waitForFunction(() => window.observedStartup.replacement.at(-1)?.reason === 'renderer-unavailable' &&
    window.observedStartup.inherited.at(-1)?.reason === 'renderer-unavailable')
  const refused = await raw()
  const unavailable = status(true, 'page', { reason: 'renderer-unavailable' })
  assert.deepEqual(refused.first, initial.first)
  assert.deepEqual(refused.replacement, [unavailable])
  assert.deepEqual(refused.inherited, [preparing, unavailable])
  assert.equal(await page.$eval('#target', input => input.value), 'Native while waiting')
  assert.equal(await page.evaluate(() => window.surfaceStatusProof.sources()), 0)
}

async function checkSuspendedStatus(page, held) {
  const rendererRequest = held ? await Promise.race([
    held.promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error('The renderer chunk was never requested')), 8_000).unref()),
  ]) : null
  if (!rendererRequest) await page.waitForFunction(() => window.surfaceStatusProof.sources() === 1)
  await page.waitForFunction(() => window.observedSuspendedStatus.committed.at(-1)?.waitingFor === 'preparing')
  await page.focus('#target')
  await page.keyboard.type('Committed input')
  await page.evaluate(() => window.surfaceStatusProof.request(true))
  await page.waitForFunction(() => window.observedSuspendedStatus.draftRendered)
  assert.ok(await page.$('[data-status-draft="false"]'), 'the draft did not commit')
  assert.equal(await page.$eval('#target', input => input.value), 'Committed input')

  if (rendererRequest) await rendererRequest.abort('failed')
  else await page.evaluate(() => window.surfaceStatusProof.rejectMaterial())
  await page.waitForFunction(() => {
    const { committed, draft } = window.observedSuspendedStatus
    return committed.length > 1 || draft.length > 0
  })
  const observed = await page.evaluate(() => window.observedSuspendedStatus)
  assert.deepEqual(observed.draft, [], 'the suspended callback must not receive status')
  assertStatusShape(observed.committed)
  assert.deepEqual(factSteps(observed.committed), [
    status(true, 'page', { waitingFor: 'preparing' }),
    status(true, 'page', { reason: rendererRequest ? 'renderer-unavailable' : 'material-unavailable' }),
  ])
  const settled = await page.waitForFunction(() => window.observedSuspendedStatus.committed.at(-1)?.isTransitioning === false, { timeout: 5_000 }).then(() => true, () => false)
  assert.ok(settled, 'the committed Surface refused while it lifted still reports isTransitioning after 5 s')
  assert.ok(await page.$('[data-status-draft="false"]'), 'the committed Surface still owns the page')
}

// The root binding's callbacks under the same discarded render: the canvas
// mounts after the draft suspends, so the lift reports its presentation with
// no render of the Surface in between.
async function checkRootSuspendedPresentation(page) {
  await page.focus('#target')
  await page.keyboard.type('Committed input')
  await page.evaluate(() => window.surfaceStatusProof.request(true))
  await page.waitForFunction(() => window.observedSuspendedStatus.draftRendered)
  assert.ok(await page.$('[data-status-draft="false"]'), 'the draft did not commit')
  await page.evaluate(() => window.surfaceStatusProof.mountCanvas())
  const heard = await page.waitForFunction(() => {
    const { committed, draft } = window.observedSuspendedStatus
    return committed.includes('scene') || draft.includes('scene')
  }, { timeout: 10_000 }).then(() => true, () => false)
  const observed = await page.evaluate(() => window.observedSuspendedStatus)
  assert.ok(heard, `the root Surface never reported the scene: ${JSON.stringify(observed)}`)
  assert.deepEqual(observed.draft, [], 'the suspended callback must not receive the presentation')
  assert.deepEqual(observed.committed, ['page', 'scene'])
  assert.ok(await page.$('[data-status-draft="false"]'), 'the committed Surface still owns the page')
  assert.equal(await page.$eval('#target', input => input.value), 'Committed input')
}

const fallbacks = new Map([
  ['status-video-cors', 'video-cross-origin'],
  ['status-video-controls', 'video-controls'],
  ['status-snapdom', 'live-fallback'],
  ['status-adapter', 'adapter-unavailable'],
])
const known = ['surface-status', 'surface-status-throw', 'surface-status-material', 'status-startup', 'status-suspended', 'status-suspended-material', 'root-status-suspended', ...fallbacks.keys()]
const scenarios = process.argv.length > 2 ? process.argv.slice(2) : known

try {
  const { port } = server.httpServer.address()
  for (const scenario of scenarios) {
    assert.ok(known.includes(scenario), `Unknown Surface status scenario: ${scenario}`)
    const page = await browser.newPage()
    const errors = []
    const videoRequests = []
    page.on('pageerror', error => errors.push(String(error)))
    page.on('request', request => {
      if (new URL(request.url()).pathname.endsWith('/surfaceVideoSnapshot.ts')) videoRequests.push(request.url())
    })
    await page.setViewport({ width: 640, height: 420, deviceScaleFactor: 1 })
    try {
      if (scenario === 'status-adapter') {
        await page.evaluateOnNewDocument(() => Object.defineProperty(navigator, 'gpu', { value: undefined }))
      }
      const held = scenario === 'status-startup' || scenario === 'status-suspended' ? await holdRendererChunk(page) : null
      if (held) await page.setCacheEnabled(false)
      await page.goto(`http://127.0.0.1:${port}/surface-status?kind=${scenario}`, { waitUntil: 'domcontentloaded' })
      await page.waitForSelector('#target')
      assert.equal(await page.evaluate(() => 'drawElementImage' in CanvasRenderingContext2D.prototype), true)
      if (!held && scenario !== 'surface-status-throw' && scenario !== 'status-adapter' && scenario !== 'root-status-suspended') {
        await page.waitForFunction(() => window.surfaceStatusProof.ready)
      }

      const fallback = fallbacks.get(scenario)
      if (fallback) {
        await request(page, true)
        await page.waitForFunction(code => window.observedFallback.at(-1)?.reason === code, {}, fallback)
        const actual = await page.evaluate(() => ({
          sources: window.surfaceStatusProof.sources(),
          status: window.observedFallback.at(-1),
        }))
        assert.equal(actual.sources, 0)
        assertStatusShape([actual.status])
        assert.deepEqual(facts(actual.status), status(true, 'page', { reason: fallback }))
        assert.equal(videoRequests.length, Number(scenario === 'status-video-cors'))
        if (scenario === 'status-snapdom') {
          await request(page, false)
          await page.waitForFunction(() => window.observedFallback.at(-1)?.requestedInScene === false)
          // A refusal is reported at rest too (gpu/surfaceStatus.ts).
          assert.deepEqual(facts(await page.evaluate(() => window.observedFallback.at(-1))), status(false, 'page', { reason: 'live-fallback' }))
        }
      } else if (scenario === 'root-status-suspended') {
        await checkRootSuspendedPresentation(page)
      } else if (scenario === 'status-suspended' || scenario === 'status-suspended-material') {
        await checkSuspendedStatus(page, held)
      } else if (held) {
        await checkStartupStatus(page, held)
      } else if (scenario === 'surface-status') {
        await checkSurfaceStatus(page)
        assert.deepEqual(videoRequests, [], 'reporting a native video must not load preparation code')
      } else {
        await checkStatusEdges(page, scenario)
      }

      if (scenario === 'surface-status-throw') {
        assert.equal(errors.length, 1)
        assert.match(errors[0], /Held-input status callback failure/)
      } else if (held) {
        assert.deepEqual(errors, ['Error: munari: the WebGPU code could not load, so Surfaces stay on the page.'])
      } else assert.deepEqual(errors, [])
      console.log(`${scenario} passed`)
    } finally {
      await page.close()
    }
  }
} finally {
  await browser.close()
  await server.close()
}
