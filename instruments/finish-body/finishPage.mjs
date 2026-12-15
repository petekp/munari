// Finish body page helpers — what the finish-body probe does inside the
// finish-demo page: set the settings card's body color, press its buttons,
// read where the card presents and the padding band the probe judges, score
// that band in each recorded image, lose every WebGPU device on demand, and
// click through the scene.
//
// Ownership: run.mjs owns the cases, the recording and the verdicts; this
// module owns the page-side reads and actions they use.
import { readPageSlots } from '../gpuPage.mjs'

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

// Wraps WebGPU device creation so a case can lose every device on demand, and
// counts the devices the page requests, so a recovery shows as a new one.
export function installDeviceLoss(fault) {
  const gpu = navigator.gpu
  if (!gpu) return
  const requestAdapter = gpu.requestAdapter.bind(gpu)
  gpu.requestAdapter = async (...args) => {
    const adapter = await requestAdapter(...args)
    if (!adapter) return adapter
    const requestDevice = adapter.requestDevice.bind(adapter)
    adapter.requestDevice = async (...deviceArgs) => {
      const device = await requestDevice(...deviceArgs)
      window.__devicesRequested = (window.__devicesRequested ?? 0) + 1
      let lose
      const lost = new Promise((resolve) => { lose = resolve })
      Object.defineProperty(device, 'lost', { value: lost })
      window.__loseDevices = [...(window.__loseDevices ?? []), () => { if (fault !== 'loss-unannounced') lose({ reason: 'unknown', message: 'finish-body probe' }); device.destroy() }]
      return device
    }
    return adapter
  }
}

export const setBody = (page, color) => page.evaluate((value) => {
  const input = document.querySelector('.fd-color input[type="color"]')
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, value)
  input.dispatchEvent(new Event('input', { bubbles: true }))
  input.dispatchEvent(new Event('change', { bubbles: true }))
}, color)

export const clickButton = (page, label) => page.evaluate((text) => {
  const button = [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === text)
  if (!button) throw new Error(`no button "${text}"`)
  button.click()
}, label)

// Where the settings card presents. Its page slot holds the card on the page and
// hides while the scene presents it; the live card then sits in a parked capture
// subtree, away from where it is drawn (decisions/lab.md). A missing slot throws,
// so a renamed marker fails the probe instead of reading as "on the page".
export const presentationOf = async (page) => {
  const slots = await page.evaluate(readPageSlots, '.fd-grid [data-context="settings"]', 1)
  if (slots === null) throw new Error('the finish demo has no settings context')
  return slots[0].presenting ? 'scene' : 'page'
}

// The settings card's top padding, inside its corner radii, and the page ground.
export const bandOf = (page) => page.evaluate(() => {
  const slot = document.querySelector('.fd-grid [data-context="settings"]')
  const card = slot.querySelector('.fd-card--settings') ?? slot
  const style = getComputedStyle(card)
  const rect = slot.getBoundingClientRect()
  const inset = Math.max(parseFloat(style.borderTopLeftRadius), parseFloat(style.borderTopRightRadius), 8) + 4
  const height = Math.min(parseFloat(style.paddingTop), 14) - 4
  const ground = getComputedStyle(document.querySelector('.fd-page')).backgroundColor.match(/\d+/g).slice(0, 3).map(Number)
  return { x: rect.left + inset, y: rect.top + 3, width: rect.width - 2 * inset, height, ground }
})

// Runs in the page: the fraction of the band within GROUND_DISTANCE of the ground.
export function createBandScorer(_reference, { band, distance }) {
  return {
    inspect(image) {
      const sx = image.width / window.innerWidth
      const sy = image.height / window.innerHeight
      const pixels = image.ctx.getImageData(Math.round(band.x * sx), Math.round(band.y * sy), Math.round(band.width * sx), Math.max(1, Math.round(band.height * sy))).data
      let near = 0
      const sum = [0, 0, 0]
      for (let i = 0; i < pixels.length; i += 4) {
        const d = Math.abs(pixels[i] - band.ground[0]) + Math.abs(pixels[i + 1] - band.ground[1]) + Math.abs(pixels[i + 2] - band.ground[2])
        if (d <= distance) near++
        for (let c = 0; c < 3; c++) sum[c] += pixels[i + c]
      }
      const count = pixels.length / 4
      return { ground: near / count, color: sum.map((total) => Math.round(total / count)) }
    },
    summarize: () => null,
  }
}

export async function clickThroughScene(page) {
  if ((await presentationOf(page)) !== 'scene') throw new Error('the cards do not present in the scene, so a click would not go through it')
  // The live control sits in the parked capture subtree, so its own rect is not
  // where it is drawn. Its offset within its card, laid onto the card's page slot,
  // is: the scene draws each card over its slot (placement match-dom, no tilt).
  const clickAt = async (selector) => {
    const point = await page.evaluate((s) => {
      const element = [...document.querySelectorAll(s)].find((e) => e.closest('.fd-grid'))
      const card = element?.closest('.fd-card')
      const slot = element?.closest('.fd-context')?.querySelector('[data-gpu-page-slot]')
      if (!card || !slot) throw new Error(`no drawn place for ${s}`)
      const c = card.getBoundingClientRect()
      const r = element.getBoundingClientRect()
      const p = slot.getBoundingClientRect()
      return {
        x: p.left + ((r.left + r.width / 2 - c.left) / c.width) * p.width,
        y: p.top + ((r.top + r.height / 2 - c.top) / c.height) * p.height,
      }
    }, selector)
    await page.mouse.move(point.x, point.y)
    await sleep(50)
    await page.mouse.click(point.x, point.y)
    await sleep(400)
  }
  const read = (selector, prop) => page.evaluate((s, p) => [...document.querySelectorAll(s)].filter((e) => e.closest('.fd-grid')).map((e) => e[p]), selector, prop)
  const failures = []
  const bag = await read('.fd-card--product .mf-button', 'textContent')
  await clickAt('.fd-card--product .mf-button')
  const bagAfter = await read('.fd-card--product .mf-button', 'textContent')
  if (bagAfter.join() === bag.join()) failures.push(`the product button did not respond: ${bag} -> ${bagAfter}`)
  const readout = await read('.fd-card--tile .mf-readout', 'textContent')
  await clickAt('.fd-card--tile .mf-segment:nth-child(2)')
  const readoutAfter = await read('.fd-card--tile .mf-readout', 'textContent')
  if (readoutAfter.join() === readout.join()) failures.push(`the segment did not change the readout: ${readout}`)
  const play = await read('.fd-card--media .fd-play', 'textContent')
  await clickAt('.fd-card--media .fd-play')
  const playAfter = await read('.fd-card--media .fd-play', 'textContent')
  if (playAfter.join() === play.join()) failures.push(`the play control did not toggle: ${play}`)
  await clickAt('.fd-card--settings input[type="text"]')
  await page.keyboard.type(' 2')
  const typed = await read('.fd-card--settings input[type="text"]', 'value')
  if (!typed.some((value) => value.endsWith(' 2'))) failures.push(`typing did not reach the field: ${typed}`)
  return { failures, observed: { bagAfter, readoutAfter, playAfter, typed } }
}
