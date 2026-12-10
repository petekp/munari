// Hosted measure — prints chrome://gpu's feature status for the browser the
// handoff gate launches, so a hosted run says whether the page rasterizes on
// the GPU. Throwaway: lives only on the measurement branch.

import puppeteer from 'puppeteer-core'
import { WEBGPU_CHROME_ARGS } from '../webgpuChrome.mjs'

const executablePath = process.env.CHROME_HEADLESS_SHELL
const browser = await puppeteer.launch({ executablePath, headless: 'shell', args: [...WEBGPU_CHROME_ARGS, '--enable-features=CanvasDrawElement', '--no-sandbox'] })
const session = await browser.target().createCDPSession()
const info = await session.send('SystemInfo.getInfo')
console.log(JSON.stringify({ version: await browser.version(), args: WEBGPU_CHROME_ARGS, featureStatus: info.gpu.featureStatus, devices: info.gpu.devices, driverBugWorkarounds: info.gpu.driverBugWorkarounds?.length }))
const page = await browser.newPage()
await page.goto('about:blank')
const adapter = await page.evaluate(async () => {
  const found = await navigator.gpu?.requestAdapter()
  return found ? { vendor: found.info.vendor, architecture: found.info.architecture, device: found.info.device, description: found.info.description, fallback: found.info.isFallbackAdapter } : null
})
console.log(JSON.stringify({ adapter }))
await browser.close()
