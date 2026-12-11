// Handoff fixture page — serves /__handoff-fidelity.html from the lab's Vite
// server, so the fixture imports the published entries exactly as a scene does.
// It also serves BLANK_PATH, an empty page on the same origin where run.mjs
// reads the WebGPU adapter before any scene starts.

import path from 'node:path'

const here = path.dirname(new URL(import.meta.url).pathname)
const FIXTURE_HTML = `<!doctype html><link rel="icon" href="data:,"><body><div id="root"></div><script type="module" src="/@fs/${path.join(here, 'handoffFixture.tsx')}"></script></body>`

export const BLANK_PATH = '/__handoff-fidelity-blank.html'

export const handoffFixturePlugin = {
  name: 'handoff-fidelity-fixture',
  configureServer(server) {
    server.middlewares.use(BLANK_PATH, (_request, response) => {
      response.setHeader('Content-Type', 'text/html')
      response.end('<!doctype html><link rel="icon" href="data:,"><title>handoff-fidelity</title>')
    })
    server.middlewares.use('/__handoff-fidelity.html', async (request, response, next) => {
      try {
        const html = await server.transformIndexHtml(request.originalUrl || '/__handoff-fidelity.html', FIXTURE_HTML)
        response.setHeader('Content-Type', 'text/html')
        response.end(html)
      } catch (error) {
        next(error)
      }
    })
  },
}
