// GPU pad page — the fixture card's region and border box, and the lab server
// and headless browser that show it, shared by probe:gpu-pad and
// probe:gpu-pad-transitions. PAD_PAGE shows the `/gpu` card (`fixture.tsx`)
// and ROOT_PAD_PAGE the root binding's (`rootFixture.tsx`), at the same BOX.
// MEASURE_PAGE shows probe:chrome-measure-cost's cards (`measureFixture.ts`),
// cross-origin isolated so its timer reads 5 µs steps, not 100 µs.
//
// Ownership: `fixture.tsx` lays out the card; each run owns its cases.

import path from 'node:path'
import { createServer } from '../checkServer.mjs'
import { launchChrome, requireChrome } from '../findChrome.mjs'
import { WEBGPU_CHROME_ARGS } from '../webgpuChrome.mjs'

const here = import.meta.dirname
const labRoot = path.resolve(here, '../../apps/lab')

// The card's region on the page in CSS px, and its border box inside it.
export const REGION = { x: 0, y: 0, width: 540, height: 440 }
export const BOX = { left: 120, top: 120, right: 420, bottom: 320 }
export const PAD_PAGE = '/__gpu-pad.html'
export const ROOT_PAD_PAGE = '/__gpu-pad-root.html'
export const MEASURE_PAGE = '/__chrome-measure.html'

const fixtureHtml = (file) => `<!doctype html><link rel="icon" href="data:,"><div id="root"></div><script type="module" src="/@fs/${path.join(here, file)}"></script>`
const PAGES = [[PAD_PAGE, 'fixture.tsx'], [ROOT_PAD_PAGE, 'rootFixture.tsx'], [MEASURE_PAGE, 'measureFixture.ts']]

const padBrowserArgs = (dpr) => [...WEBGPU_CHROME_ARGS, '--enable-features=CanvasDrawElement', `--force-device-scale-factor=${dpr}`, '--window-size=800,700']

const launchHeadless = (args) => launchChrome({ executablePath: requireChrome(), headless: true, defaultViewport: null, args })

/** Starts the lab server with the fixture page at PAD_PAGE, and any further Vite `plugins`, and a WebGPU browser at device scale `dpr`, launched by `launch(args)`. */
export async function openPadPage(name, dpr, launch = launchHeadless, plugins = []) {
  const fixturePlugin = {
    name,
    configureServer(srv) {
      for (const [page, file] of PAGES) srv.middlewares.use(page, async (req, res, next) => {
        try {
          res.setHeader('Content-Type', 'text/html')
          if (page === MEASURE_PAGE) {
            res.setHeader('Cross-Origin-Opener-Policy', 'same-origin')
            res.setHeader('Cross-Origin-Embedder-Policy', 'require-corp')
          }
          res.end(await srv.transformIndexHtml(req.originalUrl, fixtureHtml(file)))
        } catch (err) {
          next(err)
        }
      })
    },
  }
  const server = await createServer({ configFile: path.join(labRoot, 'vite.config.ts'), root: labRoot, logLevel: 'silent', server: { host: '127.0.0.1', port: 0 }, plugins: [fixturePlugin, ...plugins] })
  await server.listen()
  const origin = `http://127.0.0.1:${server.httpServer.address().port}`
  const browser = await launch(padBrowserArgs(dpr))
  return { server, origin, browser }
}
