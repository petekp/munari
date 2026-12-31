import path from 'node:path'
// oxlint-disable-next-line eslint/no-restricted-imports -- a person opens this page, and it follows an edit
import { createServer } from 'vite'
const server = await createServer({
  configFile: false, cacheDir:path.join(import.meta.dirname,'node_modules/.vite'), root: import.meta.dirname,
  server: { host: '127.0.0.1', port: 0, watch: { usePolling: true, interval: 250 }, fs: { allow: [path.resolve(import.meta.dirname,'../..')] } },
  esbuild: { jsx: 'automatic' }, logLevel: 'warn',
})
await server.listen()
console.log(`Composition probe: http://127.0.0.1:${server.httpServer.address().port}`)
process.on('SIGTERM', async () => { await server.close(); process.exit(0) })
