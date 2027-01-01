// Plume gate swap clause — a letter on the page and the grains that replace it
// are the same picture in the frame they trade places.
//
// Each letter's ink comes from a picture of that letter made elsewhere, and is
// moved to where the page shows it. Measured 2026-12-31 on the opening text at
// 3 device px per px: 0.0% of the ink's pixels differ by more than 64 of 255.
// Moving the picture to the nearest whole device pixel instead makes it 4.0%.
//
// A sheet that gains a line is stretched over its old picture until the next
// copy. Letters that come due meanwhile must wait: from the stretched picture
// they take other letters' ink. A picture is stretched when its texels are not
// as dense across as down.
import { installReader } from './canvasReader.mjs'
import { requireThat } from './session.mjs'

const PHONE = { width: 402, height: 700, deviceScaleFactor: 3 }
const DIFFERENT = 64
const INK = 24
const LIMIT = 0.01
const TEXT_ON_SHEET = 'some words'
// All from the font file the page already uses: one that arrives replaces every
// picture, and the letters then wait for that instead.
const NEW_LETTERS = 'ÀÁÂÃÄÅÆÇÈÉÊËÌÍÎÏÐÑÒÓÔÕÖØÙÚÛÜÝÞßàáâãäåæçèéêëìíîïðñòóôõöøùúûüýþÿ'

export async function verifySwap(instance, url, openPage) {
  const page = await openPage(instance, url, PHONE)
  await page.evaluate(() => localStorage.removeItem('munari-lab-plume-tuning'))
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.waitForFunction(() => window.__plumeCloud?.(), { timeout: 15_000 })
  await installReader(page)
  await page.evaluate(() => window.__plumeHoldFlights())
  await page.waitForFunction(() => window.__plumeAllReleased(), { timeout: 15_000 })
  const clip = await page.evaluate(() => {
    const { pool, values } = window.__plumeCloud()
    const release = values.time.value
    for (const mesh of pool.pageMeshes) {
      const clocks = mesh.geometry.getAttribute('aRelease')
      clocks.array.forEach((clock, slot) => { if (clock < 1e8) clocks.array[slot] = release })
      clocks.clearUpdateRanges()
      clocks.needsUpdate = true
    }
    Object.defineProperty(values.time, 'value', { get: () => release, set() {} })
    document.activeElement?.blur()
    const style = document.head.appendChild(document.createElement('style'))
    window.__plumeShow = (shown) => {
      style.textContent = `.plume-word { animation: none !important; filter: none !important; text-shadow: none !important;
        opacity: ${shown === 'page' ? 1 : 0} !important }
        .plume-canvas { visibility: ${shown === 'page' ? 'hidden' : 'visible'} !important }`
      const { gl, scene, camera } = window.__r3f
      return window.__plumeDrawUntilComplete(gl, scene, camera)
    }
    const box = document.querySelector('.plume-mirror').getBoundingClientRect()
    return { x: box.x, y: box.y, width: box.width, height: box.height }
  })
  const pictures = []
  for (const shown of ['page', 'grains']) {
    await page.evaluate((shown) => window.__plumeShow(shown), shown)
    pictures.push(await page.screenshot({ clip, captureBeyondViewport: false, encoding: 'base64' }))
  }
  const compared = await page.evaluate(async ({ pictures, ink, different }) => {
    const [letters, grains] = await Promise.all(pictures.map(async (picture) => {
      const image = new Image()
      image.src = `data:image/png;base64,${picture}`
      await image.decode()
      const canvas = new OffscreenCanvas(image.width, image.height)
      const context = canvas.getContext('2d')
      context.drawImage(image, 0, 0)
      return context.getImageData(0, 0, image.width, image.height).data
    }))
    const distance = (a, at, b, from) => Math.max(...[0, 1, 2].map((channel) => Math.abs(a[at + channel] - b[from + channel])))
    let inked = 0
    let off = 0
    for (let at = 0; at < letters.length; at += 4) {
      if (distance(letters, at, letters, 0) <= ink && distance(grains, at, letters, 0) <= ink) continue
      inked++
      if (distance(letters, at, grains, at) > different) off++
    }
    return { inked, share: off / inked }
  }, { pictures, ink: INK, different: DIFFERENT })
  await page.close()
  requireThat(compared.inked > 20_000, `the swap check saw too little ink: ${JSON.stringify(compared)}`)
  requireThat(compared.share < LIMIT, `letters change as their grains replace them: ${JSON.stringify(compared)}`)
  const grown = await verifyGrowth(instance, url, openPage)
  return `${(compared.share * 100).toFixed(2)}% of ink pixels change at the swap, ${grown}`
}

async function verifyGrowth(instance, url, openPage) {
  const page = await openPage(instance, url, PHONE)
  await page.evaluate(() => localStorage.setItem('munari-lab-plume-tuning', JSON.stringify({ holdMs: 100 })))
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.waitForFunction(() => window.__plumeCloud?.(), { timeout: 15_000 })
  await page.evaluate(() => window.__plumeHoldFlights())
  await page.waitForFunction(() => window.__plumeAllReleased(), { timeout: 15_000 })
  await page.evaluate((known, added) => {
    const { pool } = window.__plumeCloud()
    const { prepare, release } = pool
    const sheet = document.querySelector('.plume-letters')
    const seen = { before: sheet.offsetHeight, stretched: 0 }
    let map = null
    // Nothing leaves before the canvas behind the sheet has grown, so the known
    // letters are all due while it holds the old picture, on a slow machine too.
    let heightBefore = 0
    const texelsDown = () => map.repeat.y * map.height
    pool.prepare = (gl, texture, onReady) => {
      map = texture
      return prepare(gl, texture, onReady) && heightBefore > 0 && texelsDown() !== heightBefore
    }
    pool.release = (request) => {
      const across = map.repeat.x * map.width / request.frame.width
      const down = texelsDown() / request.frame.height
      if (Math.abs(across - down) > 0.02) seen.stretched++
      return release(request)
    }
    window.__plumeGrowth = () => ({ ...seen, after: sheet.offsetHeight })
    const hold = 100
    const field = document.querySelector('textarea.plume-input')
    const write = (text) => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(field, text)
      field.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText' }))
    }
    write(known)
    const knownAreDue = performance.now() + 2 * hold
    // snapDOM's next copy lands late, so several frames draw the grown sheet
    // with its old picture. Chrome's own capture has no such step to hold back.
    const copyDelay = 300
    const { decode } = HTMLImageElement.prototype
    const growSheet = () => {
      if (map === null || performance.now() < knownAreDue) {
        requestAnimationFrame(growSheet)
        return
      }
      heightBefore = texelsDown()
      HTMLImageElement.prototype.decode = function decodeLate() {
        // fixed-wait: the delay is the slow copy this check plays
        return new Promise((resolve) => { setTimeout(resolve, copyDelay) }).then(() => decode.call(this))
      }
      write(known + added)
    }
    growSheet()
  }, TEXT_ON_SHEET, NEW_LETTERS)
  await page.waitForFunction((count) => document.querySelectorAll('.plume-mirror [data-plume-unit]').length === count &&
    window.__plumeAllReleased(), { timeout: 15_000 }, [...(TEXT_ON_SHEET + NEW_LETTERS).replace(' ', '')].length)
  const growth = await page.evaluate(() => window.__plumeGrowth())
  await page.evaluate(() => localStorage.removeItem('munari-lab-plume-tuning'))
  await page.close()
  requireThat(growth.after > growth.before, `the swap check's sheet gained no line: ${JSON.stringify(growth)}`)
  requireThat(growth.stretched === 0, `letters took their ink from a stretched sheet: ${JSON.stringify(growth)}`)
  return `none of ${[...TEXT_ON_SHEET + NEW_LETTERS].length - 1} letters from a stretched sheet`
}
