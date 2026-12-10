// Load every current route and Candidate study, verifying its actual selected content.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { capability, evidenceDirectory, fixtureServer, runBrowserCases } from '../apiBrowser.mjs'

const output = await evidenceDirectory('route-smoke')
const repo = path.resolve(import.meta.dirname, '../..')
const router = await readFile(path.join(repo, 'apps/lab/src/App.tsx'), 'utf8')
const catalog = await readFile(path.join(repo, 'apps/lab/src/components/sceneCatalog.ts'), 'utf8')
const labRoster = router.match(/const LAB_SCENES = \[([\s\S]*?)\] as const/)
const demoRoster = catalog.match(/export const DEMOS = \[([\s\S]*?)\] as const/)
assert.ok(labRoster && demoRoster, 'The route roster must be discovered before coverage runs')
const demoRoutes = [...demoRoster[1].matchAll(/\bid: '([^']+)'/g)].map(match => match[1])
const labRoutes = [...labRoster[1].matchAll(/'([^']+)'/g)].map(match => match[1])
assert.ok(demoRoutes.length > 0 && labRoutes.length > 0)
const routes = ['home', ...demoRoutes, ...labRoutes]
const candidateSource = await readFile(path.join(repo, 'apps/lab/src/scenes/candidates/Candidates.tsx'), 'utf8')
const studies = [...candidateSource.matchAll(/\{ id: '([^']+)', label:/g)].map(match => match[1])
assert.ok(studies.length > 0, 'No Candidate studies were discovered')
const markers = {
  home: '.home-page[data-page-ready="true"]', workspace: '[data-munari-surface^="workspace-"]', glass: '[data-glass-root]',
  flight: '.l14-board', explode: '.specimen-stage', genie: '.gen-desk', fisheye: '.fisheye-page', slider: '.lslider-page',
  veil: '.veil-page', knobs: '.knb-page', optics: '.opt-page', logo: '.logo-page .logo-word', selection: '.sel-prose',
  candidates: '.cand-rail', refraction: '.refraction-page', gallery: '.gallery-page', crystal: '.crystal-page',
  controls: '.controls-page', 'marble-hand': '.mh-app', plume: '.plume-page', gravity: '.gv-poem', lamp: '.lamp-page',
  rain: '.rain-page', 'distortion-wave': '.wave-page', wordmark: '.wordmark-page', style: '.style-page .m-display', why: '.why-page .m-display', architecture: '.arch-page .arch-layer[aria-pressed="true"]', 'polymer-prototype': '.poly-page', 'frontier-prototype': '.frontier-page', 'beyond-prototype': '.beyond-page', 'signature-prototype': '.sig-page', 'cutaway-prototype': '.cw-page', 'material-finishes': '.mf-cards', 'finish-demo': '.fd-grid .fd-card--settings',
  light: '.light-page[data-page-ready="true"] .light-masthead-title',
  postcard: '.light-page[data-page-ready="true"] .postcard-hero-holder',
  'review-notes': '.rn-page', 'tear-planner': '.tp-stage', 'gpu-studio': '.gpu-studio-stage',
}
for (const scene of routes) assert.ok(markers[scene], `Add an actual-content marker for new route ${scene}`)

// A visitor's later loads come from a warm cache, and the first load in a fresh
// browser does not. Chrome crashed the overview's renderer on every load
// after the first and never on the first (platform.md #35), so each route loads
// again in a second tab of the same browser and must stay alive.
const REPEAT_SETTLE_MS = 3000
async function repeatLoad(browser, url, marker) {
  const page = await browser.newPage()
  let crashed = false
  page.on('error', () => { crashed = true })
  try {
    await page.goto(url, { waitUntil: 'load' })
    await page.waitForSelector(marker)
    await new Promise(resolve => setTimeout(resolve, REPEAT_SETTLE_MS))
    assert.equal(crashed, false, 'The renderer crashed on a repeat load')
    assert.equal(await page.evaluate(() => document.readyState), 'complete')
    return { crashed }
  } catch (error) {
    if (crashed) throw new Error('The renderer crashed on a repeat load', { cause: error })
    throw error
  } finally {
    await page.close().catch(() => {})
  }
}
const server = await fixtureServer('apps/lab', 'API_LAB_URL', output)
try {
  const cases = [...routes.map(scene => ({ id: scene, scene })), ...studies.map(candidate => ({ id: `candidate-${candidate}`, scene: 'candidates', candidate }))]
    .map(entry => ({ id: entry.id, async run(page) {
      const scene = process.env.ROUTE_FORCE_HOME === '1' ? 'home' : entry.scene
      const url = `${server.url}/?scene=${scene}&framed${entry.candidate ? `&candidate=${entry.candidate}` : ''}`
      await page.goto(url, { waitUntil: 'load' })
      await capability(page, true)
      await page.waitForSelector(markers[entry.scene])
      await page.evaluate(() => document.fonts.ready)
      const selected = await page.evaluate(async ({ scene, candidate }) => {
        const { demoFor } = await import('/src/components/sceneCatalog.ts')
        const titles = { home: 'Munari · Live HTML in 3D', style: 'Style guide · Munari', why: 'Why Munari · Munari', architecture: 'Architecture · Munari', 'polymer-prototype': 'Polymer prototype · Munari', 'frontier-prototype': 'Frontier prototypes · Munari', 'beyond-prototype': 'Beyond flat UI · Munari', 'signature-prototype': 'Signature prototypes · Munari', 'material-finishes': 'Material finishes · Munari', 'finish-demo': 'Finishes in use · Munari' }
        const expectedTitle = titles[scene] ?? `${demoFor(scene)?.title ?? scene} · Munari`
        return {
          title: document.title, expectedTitle,
          candidate: document.querySelector('.cand-rail [aria-current="page"] strong')?.textContent?.toLowerCase() ?? null,
          expectedCandidate: candidate ?? null,
          sceneError: document.querySelector('.scene-error')?.textContent ?? null,
          graphics: [...document.querySelectorAll('canvas')].filter(canvas => !canvas.layoutSubtree).length,
          sources: [...document.querySelectorAll('canvas')].filter(canvas => canvas.layoutSubtree).length,
        }
      }, entry)
      assert.equal(selected.title, selected.expectedTitle, 'The requested route must be selected, not Home fallback')
      assert.equal(selected.sceneError, null)
      if (entry.candidate) assert.equal(selected.candidate, entry.candidate)
      const repeat = await repeatLoad(page.browser(), url, markers[entry.scene])
      return { scene: entry.scene, ...selected, repeat, limit: 'Route selection and load only; no visual-quality or gesture claim.' }
    } }))
  await runBrowserCases(cases, output)
} finally { await server.close() }
