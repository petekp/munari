// Mask reuse proof — an unchanged headline keeps its ink mask, and a glyph edit
// that keeps the headline's size rebuilds it.
import assert from 'node:assert/strict'
import {mkdir, writeFile} from 'node:fs/promises'
import path from 'node:path'
import {tmpdir} from 'node:os'
import {createServer} from '../checkServer.mjs'
import {setChromeViewport} from '../chromeViewport.mjs'
import { WEBGPU_CHROME_ARGS } from '../webgpuChrome.mjs'
import { launchChrome, requireChrome } from '../findChrome.mjs'

const output = process.env.MASK_OUTPUT ?? path.join(tmpdir(), 'munari-mask-reuse')
await mkdir(output, {recursive: true})
const server = await createServer({root: path.resolve(import.meta.dirname, '../../apps/lab'), logLevel: 'warn', server: {host: '127.0.0.1', port: 0}})
await server.listen()
const browser = await launchChrome({executablePath: requireChrome(), headless: process.env.HEADED !== '1', defaultViewport: null, timeout: 30_000, protocolTimeout: 30_000, args: [...WEBGPU_CHROME_ARGS,'--enable-features=CanvasDrawElement']})
try {
  const open = async scene => {
    const page = await browser.newPage()
    await setChromeViewport(page, {width: 1280, height: 700})
    await page.emulateMediaFeatures([{name: 'prefers-reduced-motion', value: 'reduce'}])
    await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/?scene=${scene}&framed`, {waitUntil: 'load'})
    await page.waitForFunction(() => document.documentElement.dataset.pageReady === 'true')
    return page
  }
  const light = await open('light'), results = []
  for (const width of [1280, 390]) {
    await setChromeViewport(light, {width, height: 844})
    const ink = await light.evaluate(async () => {
      const {buildInkMask} = await import('/src/scenes/light/lightInkMask.ts')
      const inner = document.querySelector('#root .light-inner')
      const exact = (a, b, label) => {
        if (a.length !== b.length) throw Error(`${label}: length differs`)
        for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) throw Error(`${label}: byte ${i}: ${a[i]} != ${b[i]}`)
      }
      const lines = [...document.querySelectorAll('#root .light-masthead-title > span')]
      const first = buildInkMask(inner, lines)
      const same = buildInkMask(inner, lines, first)
      if (first !== same) throw Error('Unchanged native coverage did not reuse the mask')
      const word = document.querySelector('#root .light-headline-html'), original = word.textContent
      const originalWidth=word.getBoundingClientRect().width
      word.textContent = '<form>'
      if(word.getBoundingClientRect().width!==originalWidth)throw Error('The glyph-change control did not retain the original width')
      const changed = buildInkMask(inner, lines, first)
      if (changed === first) throw Error('Changed glyphs reused stale distances')
      if(changed.data.length!==first.data.length||!changed.data.some((value,index)=>value!==first.data[index]))throw Error('The same-size glyph edit must change actual mask bytes')
      word.textContent = original
      const restored = buildInkMask(inner, lines, changed)
      exact(first.data, restored.data, 'restored headline')
      return {width: innerWidth, reused: first === same, changed: first !== changed, restored: true}
    })
    assert.ok(ink.width === width, 'The page must be measured at the requested width')
    results.push({width, cache: ink})
  }
  assert.equal(results.length, 2)
  await writeFile(path.join(output, 'results.json'), JSON.stringify(results, null, 2))
  console.log(JSON.stringify(results))
} finally { await browser.close(); await server.close() }