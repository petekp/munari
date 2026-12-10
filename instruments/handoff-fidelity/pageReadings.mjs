// Page readings — the clock strip and hold marker each recorded image shows,
// and the travel of moving content where a lift stops it and after a landing,
// read in the page from the recorded images.
//
// The law: each image is decoded and read in the page, by the clock and marker
// the recorders installed (screencastCoverage.ts, holdMarker.ts). The travel
// is read at the page clock's document.timeline times: from the landing frame
// on, and back from a lift's reference frame to the stop (runOn.ts,
// decisions.md #66).
//
// Ownership: run.mjs records and plans the handoffs; this module reads the
// images; runOn.ts measures and judges travel.

import { IncompleteScreencastError } from '../screencastCoverage.ts'
import { RUN_ON_FRAMES, RUN_ON_REACH, STOP_SEARCH_FRAMES, stopOf } from './runOn.ts'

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

// The one box moving at one velocity whose travel a handoff is judged by. A
// root lift can record the content and the page's stand-in copy of it, which
// cover the same pixels; boxes that agree to 0.01 px are those pixels once.
function movingBox(handoff, landed) {
  const key = (box) => [box.left, box.top, box.right, box.bottom, ...box.velocity].map((value) => value.toFixed(2)).join()
  const moving = [...new Map(landed.flatMap((change) => change.moving).filter((box) => box.velocity).map((box) => [key(box), box])).values()]
  if (moving.length !== 1) throw new Error(`The travel is judged on one box moving at one velocity; hold change ${handoff.change} has ${moving.length}: ${moving.map(key).join('; ')}`)
  return moving[0]
}

// How far the content in `box` travels between each two consecutive images,
// against the travel its velocity gives over their page frames' times.
function readTravel(page, travel, datas, shown, box) {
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
  }, travel, datas, shown, box, RUN_ON_REACH)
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
  const box = movingBox(handoff, landed)
  if (box.steadyMs < RUN_ON_STEADY_MS) throw new IncompleteScreencastError(`The moving content ends its iteration ${Math.round(box.steadyMs)} ms after hold change ${handoff.change}`)
  return readTravel(page, travel, read.map((index) => frames[index].data), read.map((index) => readings[index].pageFrame), box)
}

// Page frames read per search step, back from the lift's reference frame.
const STOP_STEP_FRAMES = 10

// The pair of page frames in which the content a lift holds stopped (runOn.ts).
// Every page frame from that pair to the reference must have an image: a
// missed frame there could hide the step.
export async function measureStop(page, travel, frames, readings, handoff, landed) {
  const box = movingBox(handoff, landed)
  const imageOf = new Map()
  for (const [index, reading] of readings.entries()) if (reading.pageFrame !== null && !imageOf.has(reading.pageFrame)) imageOf.set(reading.pageFrame, index)
  const reference = readings[handoff.reference].pageFrame
  const pairs = []
  for (let newest = reference; reference - newest < STOP_SEARCH_FRAMES;) {
    const shown = [newest]
    while (shown.length <= STOP_STEP_FRAMES && imageOf.has(shown[0] - 1)) shown.unshift(shown[0] - 1)
    if (shown.length > 1) {
      pairs.unshift(...await readTravel(page, travel, shown.map((frame) => frames[imageOf.get(frame)].data), shown, box))
      const stop = stopOf(pairs)
      if (stop) return stop
    }
    if (shown.length <= STOP_STEP_FRAMES) throw new IncompleteScreencastError(`No image shows page frame ${shown[0] - 1}, ${reference - shown[0] + 1} before hold change ${handoff.change}`)
    newest = shown[0]
  }
  throw new Error(`The moving content stood still in all ${STOP_SEARCH_FRAMES} page frames before hold change ${handoff.change}`)
}
