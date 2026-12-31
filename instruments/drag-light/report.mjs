// drag-light report — the tables, from the raw recording run.mjs saved.
//
//   node instruments/drag-light/report.mjs <raw.json>...
//
// It turns each image's glow into a place on the slider with the still pictures
// of its own page load, and lists every reason not to trust the run.

import { readFileSync } from 'node:fs'
import { mean, widerInterval } from '../meanInterval.mjs'
import { judgeTrail, quantile, stepsOf, trailOf, withMergedMoves } from './trail.ts'

/** The largest error, in CSS px, a still place read back after the drags may show. */
const STILL_ERROR = 1
const PLAIN_ON_TIME = 0.95
const LIGHT_COST_MS = 3
/** The share of the light's steps the planted delay must move by exactly three page frames. */
const FAULT_SHOWN = 0.95

/** Place on the slider from a measured value, between the two still pictures around it. */
function placeFrom(known, key) {
  const points = known.map((still) => ({ value: still[key], place: still.place })).sort((a, b) => a.value - b.value)
  return (value) => {
    const at = Math.min(points.length - 1, Math.max(1, points.findIndex((point) => point.value >= value)))
    const upper = value > points.at(-1).value ? points.length - 1 : at
    const [from, to] = [points[upper - 1], points[upper]]
    return from.place + ((value - from.value) / (to.value - from.value)) * (to.place - from.place)
  }
}

const isRising = (known, key) => {
  const values = [...known].sort((a, b) => a.place - b.place).map((still) => still[key])
  return values.every((value, i) => i === 0 || value > values[i - 1])
}

function readLoad(load, problems) {
  const parts = [...(load.alone ? [] : ['thumb']), ...(load.light ? ['glow'] : [])]
  const trails = {}
  const everyMove = {}
  const places = {}
  for (const key of parts) {
    if (!isRising(load.known, key)) problems.push(`${load.arm}, load ${load.load}: the ${key} does not grow with the slider`)
    places[key] = placeFrom(load.known, key)
    const error = Math.max(...load.check.map((still) => Math.abs(places[key](still[key]) - still.place)))
    if (!(error <= STILL_ERROR)) problems.push(`${load.arm}, load ${load.load}: a still ${key} read back ${error.toFixed(2)} px off`)
    trails[key] = []
    everyMove[key] = []
  }
  const gaps = []
  let frames = 0
  let missing = 0
  let slowFrames = 0
  let longest = 0
  for (const drag of load.drags) {
    const times = new Map(drag.times)
    const steps = stepsOf(drag.inputs)
    const starts = drag.times.map(([, time]) => time)
    const between = starts.slice(1).map((time, i) => time - starts[i])
    const period = 1000 / 60
    const [first, last] = [steps[0].frame, steps.at(-1).frame]
    const shown = new Set(drag.images.map((image) => image.frame))
    for (let frame = first; frame <= last; frame++) {
      frames++
      if (!shown.has(frame)) missing++
    }
    slowFrames += between.filter((ms) => ms > 1.5 * period).length
    longest = Math.max(longest, ...between)
    for (const key of parts) {
      const images = drag.images.filter((image) => image[key] !== null).map((image) => ({ frame: image.frame, place: places[key](image[key]) }))
      const trailsOf = (moves) => stepsOf(moves).map((step) => trailOf(step, images, times, period))
      trails[key].push(trailsOf(drag.inputs))
      everyMove[key].push(trailsOf(withMergedMoves(drag.inputs, times)))
    }
    if (parts.length === 2) {
      for (const image of drag.images) {
        if (image.frame > first && image.frame <= last) gaps.push(Math.abs(places.glow(image.glow) - places.thumb(image.thumb)))
      }
    }
  }
  return { machineLoad: load.machineLoad, trails, everyMove, gaps, frames, missing, slowFrames, longest }
}

const shareOf = (steps, isCounted) => steps.filter(isCounted).length / steps.length
const percent = (share) => `${(share * 100).toFixed(1)} %`
const table = (head, rows) => [head, head.map(() => '---'), ...rows].map((row) => `| ${row.join(' | ')} |`).join('\n')

function trailTable(loads, problems) {
  const rows = []
  const results = {}
  for (const arm of new Set(loads.map((load) => load.arm))) {
    const read = loads.filter((load) => load.arm === arm).map((load) => readLoad(load, problems))
    const total = (key) => read.reduce((sum, load) => sum + load[key], 0)
    const gaps = read.flatMap((load) => load.gaps)
    for (const [key, name] of [['thumb', 'thumb'], ['glow', 'light']]) {
      if (!read[0].trails[key]) continue
      const judged = judgeTrail(read.map((load) => load.trails[key]))
      const worst = judgeTrail(read.map((load) => load.everyMove[key]))
      results[`${arm} ${name}`] = { judged, steps: read.flatMap((load) => load.trails[key].flat()) }
      rows.push([
        arm, name, judged.verdict,
        `${percent(judged.longest.share)} (${percent(judged.longest.low)} to ${percent(judged.longest.high)})`,
        percent(judged.shortest.share),
        `${percent(worst.longest.share)} (${percent(worst.longest.low)} to ${percent(worst.longest.high)}): ${worst.verdict}`,
        judged.longest.shares.map((share, i) => `${percent(share)} at ${read[i].machineLoad.toFixed(0)}`).join(', '),
        `${judged.longest.median} / ${judged.longest.p95}`,
        `${judged.medianMs.toFixed(0)} / ${judged.p95Ms.toFixed(0)}`,
        gaps.length ? `${quantile(gaps, 0.5).toFixed(1)} / ${quantile(gaps, 0.95).toFixed(1)}` : '',
        `${judged.unverified} of ${judged.steps}`,
        `${total('missing')} of ${total('frames')}`,
        `${total('slowFrames')} (${Math.max(...read.map((load) => load.longest)).toFixed(0)})`,
      ])
    }
  }
  return {
    results,
    text: table(['Arm', 'Part', 'Verdict', 'Within 2 refreshes, unverified at longest (95 % interval)', 'Same, unverified at shortest', 'Same, with every merged move', 'Each page load, and the machine load', 'Trail, refreshes: median / 95th', 'Trail, ms: median / 95th', 'Thumb to light, px: median / 95th', 'Unverified steps', 'Page frames with no image', 'Page frames over 25 ms (longest)'], rows),
  }
}

function checkMeasurement(results, loads, problems) {
  const plain = results['plain thumb']
  if (plain) {
    const share = shareOf(plain.steps, (trail) => trail.high <= 1)
    if (share < PLAIN_ON_TIME) problems.push(`the plain page shows only ${percent(share)} of steps at refresh 1`)
  }
  for (const engine of ['html-in-canvas', 'snapdom']) {
    const [light, late, thumb, lateThumb] = ['b E light', 'b-late E light', 'b E thumb', 'b-late E thumb'].map((name) => results[name.replace('E', engine)])
    if (!light) continue
    if (!late) {
      problems.push(`no planted delay was run with ${engine}`)
      continue
    }
    // Page frames, because the trail's allowance for inexact times rounds some steps down.
    const expected = quantile(light.steps.map((trail) => trail.frames), 0.5) + 3
    const moved = shareOf(late.steps, (trail) => trail.frames === expected)
    if (moved < FAULT_SHOWN) problems.push(`three frames of planted delay put only ${percent(moved)} of the ${engine} light's steps ${expected} page frames after their input`)
    if (lateThumb.judged.longest.median !== thumb.judged.longest.median) problems.push(`the planted delay moved the ${engine} thumb`)
  }
  for (const load of loads) {
    if (load.part === 'main' && load.arm.startsWith('c ') && load.drags.some((drag) => drag.paints > 0)) problems.push(`${load.arm} captured the panel during its drags`)
  }
}

function mainTable(loads) {
  const rows = [...new Set(loads.map((load) => load.arm))].map((arm) => {
    const drags = loads.filter((load) => load.arm === arm).flatMap((load) => load.drags)
    const sum = (read) => drags.reduce((total, drag) => total + read(drag), 0)
    const frames = sum((drag) => drag.frames)
    const middle = (key) => {
      const all = drags.flatMap((drag) => drag[key])
      return all.length ? `${quantile(all, 0.5).toFixed(2)} / ${quantile(all, 0.95).toFixed(2)}` : '–'
    }
    return [
      arm,
      arm.includes('snapdom') ? middle('captures') : middle('draws'),
      middle('uploads'),
      (sum((drag) => drag.taskMs) / frames).toFixed(2),
      (sum((drag) => drag.scriptMs) / frames).toFixed(2),
      (sum((drag) => drag.layoutMs) / frames).toFixed(2),
      (sum((drag) => drag.paints) / sum((drag) => drag.seconds)).toFixed(0),
      (frames / sum((drag) => drag.seconds)).toFixed(0),
    ]
  })
  return table(['Arm', 'In the capture call, ms: median / 95th', 'In the upload call, ms: median / 95th', 'Main thread a moving frame, ms', 'of it script', 'of it style and layout', 'Captures a second', 'Page frames a second'], rows)
}

function gpuTable(loads) {
  const perFrame = (arm) => loads.filter((load) => load.arm === arm).map((load) => load.drags.map((drag) => drag.passMs / drag.frames))
  const rows = [...new Set(loads.map((load) => load.arm))].map((arm) => [arm, mean(perFrame(arm).flat()).toFixed(2)])
  const costs = ['html-in-canvas', 'snapdom'].flatMap((engine) => {
    const [off, on] = [perFrame(`a ${engine}`), perFrame(`b ${engine}`)]
    if (off.length === 0 || off.length !== on.length) return []
    const cost = widerInterval(on.map((load, i) => load.map((ms, j) => ms - off[i][j])))
    const verdict = cost.high <= LIGHT_COST_MS ? 'pass' : cost.low > LIGHT_COST_MS ? 'fail' : 'undecided'
    return [`The light costs ${cost.mean.toFixed(2)} ms of GPU time a frame with ${engine} (95 % interval ${cost.low.toFixed(2)} to ${cost.high.toFixed(2)}): ${verdict}.`]
  })
  return [table(['Arm', 'GPU a drawn frame, ms'], rows), ...costs].join('\n\n')
}

/** The printed tables, and every reason not to trust them. Each raw recording is one load of its arms. */
export function reportOf(raws) {
  const problems = []
  const loads = raws.flatMap((raw, load) => raw.loads.map((read) => ({ ...read, load })))
  const of = (part) => loads.filter((load) => load.part === part)
  const sections = []
  if (of('trail').length) {
    const { text, results } = trailTable(of('trail'), problems)
    checkMeasurement(results, loads, problems)
    sections.push(text)
  }
  if (of('main').length) sections.push(mainTable(of('main')))
  if (of('gpu').length) sections.push(gpuTable(of('gpu')))
  return { text: sections.join('\n\n'), problems }
}

if (import.meta.main) {
  const { text, problems } = reportOf(process.argv.slice(2).map((file) => JSON.parse(readFileSync(file, 'utf8'))))
  console.log(text)
  if (problems.length > 0) console.log(`Problems:\n${problems.join('\n')}`)
}
