// Handoff fixture page — serves /__handoff-fidelity.html from the lab's Vite
// server, so the fixture imports the published entries exactly as a scene does.

import path from 'node:path'

const here = path.dirname(new URL(import.meta.url).pathname)
const FIXTURE_HTML = `<!doctype html><link rel="icon" href="data:,"><body><div id="root"></div><script type="module" src="/@fs/${path.join(here, 'handoffFixture.tsx')}"></script></body>`

export const handoffFixturePlugin = {
  name: 'handoff-fidelity-fixture',
  configureServer(server) {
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
