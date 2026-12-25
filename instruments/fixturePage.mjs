// Fixture pages — the Vite plugin that serves a browser check's own HTML page,
// through `transformIndexHtml`, from whichever app the dev server is rooted in.

/** `pages` maps each route to its HTML. */
export function servePages(name, pages) {
  return {
    name,
    configureServer(server) {
      for (const [route, html] of Object.entries(pages)) server.middlewares.use(route, async (request, response, next) => {
        try {
          const page = await server.transformIndexHtml(request.originalUrl || route, html)
          response.setHeader('Content-Type', 'text/html')
          response.end(page)
        } catch (error) {
          next(error)
        }
      })
    },
  }
}
