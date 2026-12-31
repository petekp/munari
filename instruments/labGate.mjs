// The /gpu gates' start — the lab's Vite server and a headless Chrome with
// WebGPU and HTML capture. A start that throws closes the server; after a
// start, the caller closes both.

import assert from 'node:assert/strict'
import path from 'node:path'
import { createServer } from './checkServer.mjs'
import { findChrome, launchPixelChrome } from './findChrome.mjs'
import { CAPTURE_CHROME_ARGS } from './webgpuChrome.mjs'

const labRoot = path.resolve(import.meta.dirname, '..', 'apps', 'lab')

/** Serves the lab on a free loopback port and launches Chrome. `plugins` and `server` add to the lab's Vite config. */
export async function openLab({ deviceScaleFactor, plugins = [], server: serverOptions = {} }) {
  const executablePath = findChrome()
  assert.ok(executablePath, 'Chrome executable is required (set CHROME_PATH)')
  const server = await createServer({
    configFile: path.join(labRoot, 'vite.config.ts'),
    root: labRoot,
    logLevel: 'silent',
    server: { host: '127.0.0.1', port: 0, ...serverOptions },
    plugins,
  })
  try {
    await server.listen()
    const baseUrl = `http://127.0.0.1:${server.httpServer.address().port}`
    const browser = await launchPixelChrome(deviceScaleFactor, {
      executablePath, headless: true, args: [...CAPTURE_CHROME_ARGS, '--ignore-gpu-blocklist'],
    })
    return { server, baseUrl, browser }
  } catch (error) {
    await server.close()
    throw error
  }
}
