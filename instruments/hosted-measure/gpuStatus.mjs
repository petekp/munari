// Hosted measure — prints chrome://gpu's feature status for the browser the
// handoff gate launches, so a hosted run says whether the page rasterizes on
// the GPU. Throwaway: lives only on the measurement branch.

import puppeteer from 'puppeteer-core'
import { WEBGPU_CHROME_ARGS } from '../webgpuChrome.mjs'

const executablePath = process.env.CHROME_HEADLESS_SHELL
const browser = await puppeteer.launch({ executablePath, headless: 'shell', args: [...WEBGPU_CHROME_ARGS, '--enable-features=CanvasDrawElement', '--no-sandbox'] })
const page = await browser.newPage()
await page.goto('chrome://gpu', { waitUntil: 'load' })
await new Promise((resolve) => setTimeout(resolve, 1500))
const text = await page.evaluate(() => {
  const deep = (node) => {
    let out = ''
    for (const child of node.childNodes) {
      if (child.nodeType === 3) out += child.textContent
      else {
        out += deep(child)
        if (child.shadowRoot) out += deep(child.shadowRoot)
      }
      if (child.nodeType === 1 && /^(LI|TR|DIV|H3)$/.test(child.tagName)) out += '\n'
    }
    return out
  }
  return deep(document.body)
})
const lines = text.split('\n').map((line) => line.trim()).filter(Boolean)
const start = lines.findIndex((line) => /Graphics Feature Status/.test(line))
console.log(JSON.stringify({ version: await browser.version(), args: WEBGPU_CHROME_ARGS, status: lines.slice(start, start + 24) }, null, 1))
const adapter = await page.evaluate(async () => {
  const found = await navigator.gpu?.requestAdapter()
  return found ? { vendor: found.info.vendor, architecture: found.info.architecture, device: found.info.device, description: found.info.description, fallback: found.info.isFallbackAdapter } : null
})
console.log(JSON.stringify({ adapter }))
await browser.close()
