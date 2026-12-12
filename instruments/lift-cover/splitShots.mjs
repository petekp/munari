// Split Card screenshots — what probe:lift-cover's root fixture shows of Split Left
// while Split Right still cannot write color, and how far it moved from before the lift.
//
// A part of a two-part Surface that draws while the other part waits draws over its own
// page copy, and a pixel of alpha a shows a(1-a) of the content a second time
// (decisions.md #122). The draw records say whether that happened, and switchVerdict.mjs
// judges them. The screenshots say how far the page moved, which is reported, not judged.
// A switch with no screenshot during the wait fails, because it never reached the wait.

import { SPLIT_PARTS } from './switchVerdict.mjs'

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

// A screenshot of the page box of the part whose label starts with `label`, as a data URL.
export async function shotOf(page, label) {
  const clip = await page.evaluate((name) => {
    const strong = [...document.querySelectorAll('strong')].find((el) => el.textContent?.startsWith(name))
    const card = strong?.closest('.card')?.getBoundingClientRect()
    return card ? { x: card.left, y: card.top, width: card.width, height: card.height } : null
  }, label)
  if (!clip) throw new Error(`The root fixture shows no ${label}`)
  return `data:image/png;base64,${await page.screenshot({ clip, captureBeyondViewport: false, encoding: 'base64' })}`
}

// Split Left once Split Card may present while Split Right still cannot write color, or
// null when that never happened.
export async function shotWhileRightHeld(page) {
  const held = await page.waitForFunction(() => window.__liftCover.heldInGlAt !== null, { polling: 16, timeout: 2000 })
    .then(() => true, (error) => { if (error.name === 'TimeoutError') return false; throw error })
  if (!held) return null
  await sleep(150)
  return shotOf(page, SPLIT_PARTS.left)
}

// The largest change of any channel between two screenshots, in 8-bit levels, and how many
// pixels changed by more than 8 levels.
export const pixelChange = (page, before, after) => page.evaluate(async (urls) => {
  const read = async (url) => {
    const image = new Image()
    image.src = url
    await image.decode()
    const canvas = new OffscreenCanvas(image.width, image.height)
    const context = canvas.getContext('2d')
    context.drawImage(image, 0, 0)
    return context.getImageData(0, 0, image.width, image.height).data
  }
  const [a, b] = await Promise.all(urls.map(read))
  let max = 0
  let count = 0
  for (let i = 0; i < a.length; i += 4) {
    const change = Math.max(Math.abs(a[i] - b[i]), Math.abs(a[i + 1] - b[i + 1]), Math.abs(a[i + 2] - b[i + 2]))
    max = Math.max(max, change)
    if (change > 8) count++
  }
  return { max, count }
}, [before, after])
