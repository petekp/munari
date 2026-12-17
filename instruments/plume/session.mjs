// Plume gate session — the Chrome, lab server and page every Plume entry
// opens, and the text-entry steps they share. run.mjs is the full gate;
// flow.mjs is the shorter entry CI runs on both renderer backends.
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import { plumeTuning } from '../../apps/lab/src/scenes/plume/plumeTuning.ts'
import { findChrome, launchChrome } from '../findChrome.mjs'
import { WEBGPU_CHROME_ARGS } from '../webgpuChrome.mjs'
import { installCloudProbe } from './cloudProbe.mjs'
import { installFlightHold } from './flightHold.mjs'
import { act } from './panelDriver.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
export const chromePath = findChrome()
export const strict = process.env.STRICT_CAPABILITY === '1'
export const viewport = { width: 1280, height: 900, deviceScaleFactor: 1 }
export const text = 'Small particles rise\ninto the evening air.'
export const inputSelector = 'textarea.plume-input'
export const restoreSelector = '[data-plume-restore]'
export const clearSelector = '[data-plume-clear]'
// Page errors and console errors from every page this process opens.
export const errors = []
// SLOWCPU throttles each page's main thread by that factor, as Chrome's
// CPU throttling does. GL=swiftshader draws WebGL with SwiftShader, the
// software renderer CI's runners use, on a machine that has a GPU.
const slowCpu = Number(process.env.SLOWCPU ?? 1)
const softwareGl = process.env.GL === 'swiftshader' ? ['--use-angle=swiftshader'] : []

export function skip(name, reason) {
  const message = `${name} SKIPPED: ${reason}`
  console.warn(process.env.GITHUB_ACTIONS ? `::warning::${message}` : message)
  process.exitCode = strict ? 1 : 0
}

export function launch(headless, capture = true) {
  return launchChrome({
    executablePath: chromePath,
    headless,
    args: [
      ...WEBGPU_CHROME_ARGS,
      capture ? '--enable-features=CanvasDrawElement' : '--disable-features=CanvasDrawElement',
      '--ignore-gpu-blocklist',
      '--enable-unsafe-swiftshader',
      ...softwareGl,
      '--disable-backgrounding-occluded-windows',
      '--disable-renderer-backgrounding',
    ],
  })
}

export async function capable(instance) {
  const page = await instance.newPage()
  const supported = await page.evaluate(() => {
    const canvas = document.createElement('canvas')
    const context = canvas.getContext('2d')
    return context !== null && 'drawElementImage' in context && 'requestPaint' in canvas
  })
  await page.close()
  return supported
}

export async function openPage(instance, url, size = viewport) {
  const page = await instance.newPage()
  if (slowCpu > 1) await page.emulateCPUThrottling(slowCpu)
  await page.setViewport(size)
  await page.evaluateOnNewDocument(installFlightHold)
  await page.evaluateOnNewDocument(installCloudProbe)
  page.on('pageerror', (error) => errors.push(String(error)))
  page.on('console', (message) => {
    if (message.type() === 'error' && !message.location().url?.endsWith('/favicon.ico')) {
      errors.push(message.text())
    }
  })
  await page.goto(url, { waitUntil: 'domcontentloaded' })
  await page.waitForSelector(inputSelector, { visible: true })
  await page.evaluate(() => document.fonts.ready)
  return page
}

export async function startLab() {
  const server = await createServer({
    root: path.join(repoRoot, 'apps', 'lab'),
    configFile: path.join(repoRoot, 'apps', 'lab', 'vite.config.ts'),
    logLevel: 'warn',
    server: { host: '127.0.0.1', port: 0 },
  })
  await server.listen()
  return server
}

// The renderer backend the run asked for: three falls back to WebGL 2 by
// itself when WebGPU has no adapter, which would test one backend twice.
export async function requireBackend(page) {
  const expected = process.env.MUNARI_BACKEND === 'webgl2' ? 'webgl2' : 'webgpu'
  await page.waitForFunction(() => window.__r3f?.gl?.backend)
  const actual = await page.evaluate(() => window.__r3f.gl.backend.isWebGPUBackend ? 'webgpu' : 'webgl2')
  if (actual !== expected) throw new Error(`the scene ran on ${actual}, not the requested ${expected}`)
}

export function labUrl(server) {
  return `http://127.0.0.1:${server.httpServer.address().port}/?scene=plume&framed`
}

export async function enterText(page, value) {
  await act(page, clearSelector)
  await page.click(inputSelector)
  await page.keyboard.type(value, { delay: 12 })
  await page.waitForFunction((value) => document.querySelector('textarea.plume-input')?.value === value,
    undefined, value)
}

export async function waitForGone(page) {
  await page.waitForFunction(() => {
    const words = [...document.querySelectorAll('.plume-mirror .plume-word')]
    return words.length > 0 && words.every((word) => word.dataset.phase === 'gone' &&
      Number(getComputedStyle(word).opacity) < 0.001)
  }, { timeout: plumeTuning.holdMs + plumeTuning.durationMs + 5_000 })
}
