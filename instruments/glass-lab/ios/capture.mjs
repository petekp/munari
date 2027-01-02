// Glass references — run on macOS against a dedicated, booted Simulator.
// The two renderers consume the same full-screen PNGs. Only the material
// changes. Verify.swift rejects mismatched inputs before writing each crop.

import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, watch, writeFileSync } from 'node:fs'
import path from 'node:path'
import { once } from 'node:events'
import { createServer } from '../../checkServer.mjs'
import { launchChrome, requireChrome } from '../../findChrome.mjs'
import { CAPTURE_CHROME_ARGS } from '../../webgpuChrome.mjs'
import { waitForCanvasSettle } from '../../gpuSettle.mjs'
import { watchPageErrors } from '../../pageErrors.mjs'
import { plate, drawPlate } from './plates.mjs'
import { drawInputs } from './specimens.mjs'

const folder = import.meta.dirname
const root = path.resolve(folder, '../../..')
const spec = path.join(root, 'apps/lab/src/scenes/glass-lab/ios/specimens.json')
const replay = process.argv[2] === '--replay' ? path.resolve(process.argv[3]) : null
const primary = JSON.parse(readFileSync(spec, 'utf8'))
const config = replay
  ? JSON.parse(readFileSync(path.join(replay, 'specimens.json'), 'utf8'))
  : process.argv[3]
    ? plate(primary, process.argv[3])
    : primary
const { width, height, scale } = config
const id = process.argv[2]
assert.ok(id, 'Pass the UUID of a booted iPhone simulator')
const run = (command, ...args) => execFileSync(command, args, { encoding: 'utf8', timeout: 90000 }).trim()
const sim = (...args) => run('xcrun', 'simctl', ...args)
if (!replay) {
  const { devices } = JSON.parse(sim('list', 'devices', 'booted', '--json'))
  const runtime = 'com.apple.CoreSimulator.SimRuntime.' + config.system.replaceAll(/[ .]/g, '-')
  const device = devices[runtime]?.find((item) => item.udid === id)
  assert.equal(
    device?.deviceTypeIdentifier,
    'com.apple.CoreSimulator.SimDeviceType.' + config.device.replaceAll(' ', '-'),
    'Wrong simulator or OS',
  )
}
const out = path.join(folder, 'out')
mkdirSync(out, { recursive: true })
const output = mkdtempSync(path.join(out, 'reference-'))
const bundle = 'local.munari.GlassReference.' + path.basename(output)
const file = (name) => path.join(output, name)
writeFileSync(file('specimens.json'), JSON.stringify(config))
console.log(config.device, config.system, output)

async function web() {
  const server = await createServer({
    root: folder,
    configFile: false,
    logLevel: 'error',
    server: { host: '127.0.0.1', port: 0, open: false, hmr: false, fs: { allow: [root] } },
    oxc: { jsx: { runtime: 'automatic' } },
  })
  const browser = await launchChrome({ executablePath: requireChrome(), headless: true, args: CAPTURE_CHROME_ARGS })
  try {
    await server.listen()
    const page = await browser.newPage()
    const errors = watchPageErrors(page)
    await page.evaluateOnNewDocument((data) => {
      window.fixtureSpec = data
    }, config)
    if (replay) {
      for (const entry of ['backdrop', 'symbols', 'bare', 'control', 'glass', 'material'])
        copyFileSync(path.join(replay, entry + '.png'), file(entry + '.png'))
      await page.setViewport({ width, height, deviceScaleFactor: scale })
    } else await (config.plate ? drawPlate : drawInputs)(page, root, output, config)
    const host = 'http://127.0.0.1:' + server.httpServer.address().port
    for (const mode of ['webbare', 'webcontrol', 'webmaterial', 'web']) {
      const params = new URLSearchParams({ mode, name: path.basename(output) })
      await page.goto(host + '/sample.html?' + params)
      await page.waitForFunction(
        (mode, parts) => {
          const d = document.documentElement.dataset
          const needsGlass = mode === 'web' || mode === 'webmaterial'
          return d.paper === 'scene' && (!needsGlass || parts.every((part) => d[part] === 'scene'))
        },
        {},
        mode,
        config.objects.map((part) => part.key),
      )
      const read = () => page.evaluate(() => window.fixture())
      await waitForCanvasSettle(page, read, mode, 6000)
      assert.equal((await read()).engine, 'html-in-canvas')
      const size = await page.$eval('#root>div>canvas', (node) => [node.width, node.height])
      assert.deepEqual(size, [width * scale, height * scale])
      await page.screenshot({ path: file(mode + '.png') })
      assert.deepEqual(errors, [])
    }
  } finally {
    await browser.close()
    await server.close()
  }
}

function capture(mode) {
  const destination = file(mode + '.png')
  let previous
  for (let i = 0; i < 18; i++) {
    sim('io', id, 'screenshot', '--type=png', destination)
    const frame = readFileSync(destination)
    if (i >= 3 && frame.equals(previous)) return
    previous = frame
  }
  throw new Error('Simulator did not settle for ' + mode)
}

async function native() {
  const app = file('GlassReference.app')
  mkdirSync(app)
  copyFileSync(path.join(folder, 'Info.plist'), path.join(app, 'Info.plist'))
  run('plutil', '-replace', 'CFBundleIdentifier', '-string', bundle, path.join(app, 'Info.plist'))
  for (const name of ['specimens.json', 'backdrop.png', 'symbols.png']) copyFileSync(file(name), path.join(app, name))
  const sdk = run('xcrun', '--sdk', 'iphonesimulator', '--show-sdk-path')
  run(
    'xcrun',
    '--sdk',
    'iphonesimulator',
    'swiftc',
    '-parse-as-library',
    '-target',
    'arm64-apple-ios26.0-simulator',
    '-sdk',
    sdk,
    path.join(folder, 'Native.swift'),
    '-o',
    path.join(app, 'GlassReference'),
  )
  run('codesign', '-fs', '-', app)
  sim('install', id, app)
  try {
    const docs = path.join(sim('get_app_container', id, bundle, 'data'), 'Documents')
    for (const mode of ['bare', 'control', 'material', 'glass']) {
      const key = path.basename(output) + '-' + mode
      const ready = path.join(docs, key + '.ready')
      const watcher = watch(docs)
      try {
        execFileSync('xcrun', ['simctl', 'launch', '--terminate-running-process', id, bundle], {
          env: { ...process.env, SIMCTL_CHILD_GLASS_CAPTURE: mode, SIMCTL_CHILD_GLASS_KEY: key },
          timeout: 30000,
        })
        const signal = AbortSignal.timeout(12000)
        while (!existsSync(ready)) await once(watcher, 'change', { signal })
      } finally {
        watcher.close()
      }
      const info = readFileSync(ready, 'utf8')
      assert.ok(info.startsWith('mode=' + mode + ' ') && info.endsWith('reduceTransparency=false'), info)
      capture(mode)
    }
  } finally {
    sim('uninstall', id, bundle)
  }
}

await web()
if (!replay) await native()
mkdirSync(file('crops'))
run('xcrun', 'swiftc', '-O', path.join(folder, 'Verify.swift'), '-o', file('verify'))
execFileSync(file('verify'), [], { cwd: output, stdio: 'inherit' })
console.log('Verified crops:', file('crops'))
