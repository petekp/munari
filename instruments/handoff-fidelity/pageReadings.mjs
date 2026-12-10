// Page readings — the clock strip and hold marker each recorded image shows,
// and the run-on of moving content after a landing, read in the page from the
// recorded images.
//
// The law: each image is decoded and read in the page, by the clock and marker
// the recorders installed (screencastCoverage.ts, holdMarker.ts). The run-on
// reads the frames from the landing frame on, at the page clock's
// document.timeline times (runOn.ts, decisions.md #66).
//
// Ownership: run.mjs records and plans the handoffs; this module reads the
// images; runOn.ts measures and judges travel.

import { IncompleteScreencastError } from '../screencastCoverage.ts'
import { RUN_ON_FRAMES, RUN_ON_REACH } from './runOn.ts'

export async function readStrips(page, frames) {
  const readings = []
  for (const frame of frames) {
    readings.push(await page.evaluate(async (data) => {
      const image = new Image()
      image.src = `data:image/png;base64,${data}`
      await image.decode()
      const canvas = document.createElement('canvas')
      canvas.width = image.width
      canvas.height = image.height
      const context = canvas.getContext('2d', { willReadFrequently: true })
      if (!context) throw new Error('No 2D context to read a recorded image')
      context.drawImage(image, 0, 0)
      const scaleX = image.width / innerWidth
      const scaleY = image.height / innerHeight
      return { pageFrame: window.__screencastClock.read(context, scaleX, scaleY), hold: window.__handoffHoldMarker.read(context, scaleX, scaleY) }
    }, frame.data))
  }
  return readings
}

// How far the content moving in a landing travels between each of the page
// frames from the landing frame on, against the travel its velocity gives
// (runOn.ts).
// The moving content must keep its velocity this long after a landing, so the
// frames the run-on reads show it on one straight run; a recording that lands
// closer to the end of the content's iteration is recorded again.
const RUN_ON_STEADY_MS = ((RUN_ON_FRAMES + 2) * 1000) / 60

export async function measureRunOn(page, travel, frames, readings, handoff, landed) {
  const read = handoff.compared.slice(0, RUN_ON_FRAMES + 1)
  if (read.length < RUN_ON_FRAMES + 1) throw new Error(`Hold change ${handoff.change} has ${read.length - 1} page frames after its landing to judge the run-on by, not ${RUN_ON_FRAMES}`)
  const moving = landed.flatMap((change) => change.moving).filter((box) => box.velocity)
  if (moving.length !== 1) throw new Error(`The run-on is judged on one box moving at one velocity; hold change ${handoff.change} has ${moving.length}`)
  const [box] = moving
  if (box.steadyMs < RUN_ON_STEADY_MS) throw new IncompleteScreencastError(`The moving content ends its iteration ${Math.round(box.steadyMs)} ms after hold change ${handoff.change}`)
  return page.evaluate(async (travel, datas, shown, box, reachFrames) => {
    const load = async (data) => {
      const image = new Image()
      image.src = `data:image/png;base64,${data}`
      await image.decode()
      const canvas = document.createElement('canvas')
      canvas.width = image.width
      canvas.height = image.height
      const context = canvas.getContext('2d', { willReadFrequently: true })
      if (!context) throw new Error('No 2D context to read a recorded image')
      context.drawImage(image, 0, 0)
      return context
    }
    const images = await Promise.all(datas.map(load))
    const times = shown.map((frame) => window.__screencastClock.timeOf(frame))
    if (times.includes(null)) throw new Error(`The page clock kept no time for a page frame among ${shown.join(', ')}`)
    const { width: imageWidth, height: imageHeight } = images[0].canvas
    const scaleX = imageWidth / innerWidth
    const scaleY = imageHeight / innerHeight
    const axis = Math.abs(box.velocity[0]) >= Math.abs(box.velocity[1]) ? 'x' : 'y'
    const speed = axis === 'x' ? box.velocity[0] * scaleX : box.velocity[1] * scaleY
    const reach = Math.abs(speed) * (1000 / 60) * reachFrames
    const left = Math.max(0, Math.floor(box.left * scaleX - (axis === 'x' ? reach : 0)))
    const top = Math.max(0, Math.floor(box.top * scaleY - (axis === 'y' ? reach : 0)))
    const right = Math.min(imageWidth, Math.ceil(box.right * scaleX + (axis === 'x' ? reach : 0)))
    const bottom = Math.min(imageHeight, Math.ceil(box.bottom * scaleY + (axis === 'y' ? reach : 0)))
    const [width, height] = [right - left, bottom - top]
    const regions = images.map((image) => image.getImageData(left, top, width, height).data)
    const round = (value) => Math.round(value * 100) / 100
    return regions.slice(1).map((after, i) => ({
      expected: round(speed * (times[i + 1] - times[i])),
      measured: round(travel(regions[i], after, width, height, axis, reach)),
      tolerance: round(Math.abs(speed) * (times[i + 1] - times[i]) / 2),
    }))
  }, travel, read.map((index) => frames[index].data), read.map((index) => readings[index].pageFrame), box, RUN_ON_REACH)
}
