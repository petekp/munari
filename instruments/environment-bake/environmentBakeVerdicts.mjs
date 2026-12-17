// Environment bake verdicts — what each mode's record must show, as
// failure lines. run.mjs loads the page; this module judges what it
// recorded, so each check reads beside the observations it needs.
//
// Ownership: main.tsx and its mode modules record; this module judges.

import { compareImages } from '../colorDifference.mjs'

// The sphere row the atlas mode renders: five discs of radius 0.45 world
// units, 64 px per unit, centred 64 px apart on a 320 × 64 canvas. The
// judged disc leaves 3 px of rim, where a disc's edge pixel lands on one
// side or the other of a sub-pixel difference.
const ROW = { width: 320, height: 64, radius: 0.45 * 64 - 3 }
const inDisc = (pixel) => {
  const x = (pixel % ROW.width) + 0.5
  const y = Math.floor(pixel / ROW.width) + 0.5
  const centre = (Math.floor(x / 64) + 0.5) * 64
  return Math.hypot(x - centre, y - ROW.height / 2) <= ROW.radius
}
// Bars on the bake against three's own atlas, in ΔE2000 over the discs.
// The parity bar for a bake and for a scene's move onto it (decisions.md #135).
const PARITY_MEAN = 1
const PARITY_MAX = 2

const of = (record, kind) => record.events.filter((event) => event.k === kind)

function atlasDimensions(record) {
  const events = of(record, 'dimensions')
  const failures = events
    .filter((event) => event.bakeWidth !== event.threeWidth || event.bakeHeight !== event.threeHeight)
    .map((event) => `face ${event.faceSize}: atlas ${event.bakeWidth}×${event.bakeHeight}, three's ${event.threeWidth}×${event.threeHeight}`)
  if (events.length !== 5) failures.push(`${events.length} face sizes measured of 5`)
  return failures
}

function atlasComparison(record, event, log) {
  const failures = []
  const three = Buffer.from(record.images[`${event.name}:three`], 'base64')
  const bake = Buffer.from(record.images[`${event.name}:bake`], 'base64')
  const { mean, max, count } = compareImages(three, bake, inDisc)
  log(`${event.name}: ΔE2000 mean ${mean.toFixed(3)} max ${max.toFixed(3)} over ${count} px; atlas ${event.bakeWidth}×${event.bakeHeight}, three's ${event.threeWidth}×${event.threeHeight}`)
  if (event.gated !== false && (mean > PARITY_MEAN || max > PARITY_MAX)) failures.push(`${event.name}: ΔE2000 mean ${mean.toFixed(3)}, max ${max.toFixed(3)} against three's atlas (bars ${PARITY_MEAN}, ${PARITY_MAX})`)
  if (count < 5 * Math.PI * (ROW.radius - 1) ** 2) failures.push(`${event.name}: only ${count} disc pixels judged`)
  const lit = [...three].filter((value, index) => index % 4 !== 3 && value > 24).length
  if (lit < count) failures.push(`${event.name}: three's spheres are dark (${lit} lit channels), so the comparison shows nothing`)
  return failures
}

function atlasComparisons(record, log) {
  const events = of(record, 'compare')
  const failures = events.flatMap((event) => atlasComparison(record, event, log))
  if (events.length !== 13) failures.push(`${events.length} comparisons of 13`)
  return failures
}

function atlasClearBox(record, log) {
  return of(record, 'clear-box').flatMap((event) => {
    log(`clear-colour box renders: texture bake ${event.texture}, scene bake ${event.scene}`)
    const failures = []
    if (event.texture !== 0) failures.push(`a texture bake drew three's clear-colour box ${event.texture} times`)
    if (event.scene < 1) failures.push('a scene bake with a colour background drew no clear-colour box, so the counter sees nothing')
    return failures
  })
}

function atlasState(record) {
  const events = of(record, 'state')
  const failures = events.flatMap((event) => {
    const found = []
    if (event.before !== event.after) found.push(`renderer state changed by a bake${event.throwing ? ' that threw' : ''}: before ${event.before}, after ${event.after}`)
    if (event.throwing && event.threw === 'none') found.push('the throwing bake did not reject')
    if (!event.throwing && event.threw !== 'none') found.push(`a bake rejected: ${event.threw}`)
    return found
  })
  if (events.length !== 2) failures.push(`${events.length} state cases of 2`)
  return failures
}

function atlasAbort(record, log) {
  const events = of(record, 'abort')
  const failures = events.flatMap((event) => {
    log(`abort: ${event.buildingAtAbort} builds running at abort, ${event.buildingAtSettle} at settle, ${event.outcome}`)
    const found = []
    if (event.threwAtCall) found.push('bakeEnvironment threw instead of rejecting')
    if (event.buildingAtAbort < 1) found.push('no build was running when the abort came, so the case shows nothing')
    if (event.buildingAtSettle !== 0) found.push(`the aborted bake settled with ${event.buildingAtSettle} builds still running`)
    if (event.outcome !== 'rejected with the reason') found.push(`the aborted bake ${event.outcome}`)
    return found
  })
  if (record.backend === 'webgpu' && events.length !== 1) failures.push('the abort case did not run')
  return failures
}

function atlas(record, log) {
  return [
    ...atlasDimensions(record),
    ...atlasComparisons(record, log),
    ...atlasClearBox(record, log),
    ...atlasState(record),
    ...atlasAbort(record, log),
  ]
}

const WARMUP_MS = 500
const MEASURE_MS = 3000

function liveRate(record, log, rate) {
  const inWindow = (event) => event.t >= WARMUP_MS && event.t < WARMUP_MS + MEASURE_MS
  const frames = of(record, 'frame').filter(inWindow).length / (MEASURE_MS / 1000)
  const bakes = of(record, 'bake').filter(inWindow).length / (MEASURE_MS / 1000)
  const expected = Math.min(rate, frames)
  log(`asked ${rate}/s: ${bakes.toFixed(2)} bakes/s at ${frames.toFixed(1)} frames/s, expected ${expected.toFixed(2)}`)
  if (frames < 20) return [`the canvas drew ${frames.toFixed(1)} frames/s, too few to measure a rate`]
  return Math.abs(bakes - expected) > 1 ? [`${bakes.toFixed(2)} bakes/s, expected ${expected.toFixed(2)} ±1`] : []
}

function liveRest(record, log) {
  const failures = []
  const [start] = of(record, 'changes-start')
  const [stream] = of(record, 'stream-end')
  const [end] = of(record, 'changes-end')
  if (!start || !stream) return ['the changes never ran']
  if (!end) return ['the last change of the stream was not baked: nothing baked after the changes stopped']
  const during = of(record, 'bake').filter((event) => event.t >= start.t && event.t <= stream.t)
  const after = of(record, 'bake').filter((event) => event.t > end.t)
  const lastBake = after.at(-1) ?? during.at(-1)
  const settled = (lastBake?.t ?? end.t) + 250
  const restFrames = of(record, 'frame').filter((event) => event.t > settled)
  const streamFrames = of(record, 'frame').filter((event) => event.t >= start.t && event.t <= stream.t)
  log(`${during.length} bakes in 1 s of changes at 100/s, ${after.length} after, in ${streamFrames.length} frames; last bake saw change ${lastBake?.change}, final ${end.change}; ${restFrames.length} frames at rest`)
  if (during.length > 22) failures.push(`${during.length} bakes in one second at 20/s`)
  if (during.length < 15) failures.push(`${during.length} bakes in one second of changes at 20/s`)
  if (!lastBake || lastBake.change !== end.change) failures.push(`the last change (${end.change}) was not baked; the last bake saw ${lastBake?.change}`)
  if (after.length > 1) failures.push(`${after.length} bakes after the changes stopped`)
  if (restFrames.length > 0) failures.push(`${restFrames.length} frames at rest`)
  // A demand canvas draws the frame that bakes and no other: a bake that asked for a frame drew about two per bake.
  if (streamFrames.length > 1.5 * during.length + 2) failures.push(`${streamFrames.length} frames for ${during.length} bakes on a demand canvas`)
  return failures
}

function liveThrow(record, log) {
  const errors = of(record, 'error')
  const bakes = of(record, 'bake')
  const firstError = errors[0]?.t ?? Infinity
  const restFrames = of(record, 'frame').filter((event) => event.t > firstError + 250)
  log(`${errors.length} errors, ${bakes.length} bakes, ${restFrames.length} frames after the error`)
  const failures = []
  if (errors.length !== 1) failures.push(`${errors.length} errors reported, expected 1`)
  if (bakes.length > 0) failures.push(`${bakes.length} bakes completed with a throwing beforeBake`)
  if (restFrames.length > 0) failures.push(`${restFrames.length} frames after the error`)
  return failures
}

function frameOrder(record, log) {
  const frames = of(record, 'frame').map((event) => event.frame)
  const judged = frames.slice(10)
  const bakes = of(record, 'bake')
  const early = bakes.filter((event) => event.callbacksRan !== 2)
  const perFrame = judged.map((frame) => bakes.filter((event) => event.frame === frame).length)
  const wrong = judged.filter((_, index) => perFrame[index] !== 1)
  log(`${bakes.length} bakes over ${frames.length} recorded frames; ${early.length} before a frame callback ran; frames without exactly one bake: ${wrong.length}`)
  const failures = []
  if (early.length > 0) failures.push(`${early.length} bakes ran before the frame's callbacks (first saw ${early[0].callbacksRan} of 2)`)
  if (wrong.length > 0) failures.push(`${wrong.length} of ${judged.length} frames without exactly one bake, first frame ${wrong[0]}`)
  if (of(record, 'onLoaded').length !== 1) failures.push('<Loading> did not complete')
  return failures
}

// ── claims ───────────────────────────────────────────────────────────

const colours = (record) => of(record, 'frame').map((event) => event.color)
const summary = (list) => list.reduce((runs, colour) => {
  const last = runs.at(-1)
  if (last && last[0] === colour) last[1]++
  else runs.push([colour, 1])
  return runs
}, []).map(([colour, count]) => `${colour}×${count}`).join(' ')

function sequence(record, log, allowed, ending) {
  const list = colours(record)
  log(`colours by frame: ${summary(list)}`)
  const failures = []
  const shown = list.filter((colour, index) => index === 0 || colour !== list[index - 1])
  const trimmed = shown[0] === 'black' ? shown.slice(1) : shown
  if (trimmed.join(' ') !== allowed.join(' ')) failures.push(`colour runs ${trimmed.join(' → ')}, expected ${allowed.join(' → ')}`)
  if (list.at(-1) !== ending) failures.push(`ended ${list.at(-1)}, expected ${ending}`)
  return failures
}

function strictOrPlain(record, log, strict) {
  const released = of(record, 'released')
  const [unmount] = of(record, 'unmount')
  log(`${released.length} onSourceReleased calls; pipelines at unmount ${unmount?.pipelines}`)
  const failures = []
  if (!unmount) failures.push('never unmounted')
  else {
    const early = released.filter((event) => event.t < unmount.t)
    if (early.length > 0) failures.push(`onSourceReleased ran ${early.length} times before the unmount${strict ? ', from StrictMode\'s remount' : ''}`)
  }
  if (released.length !== 1) failures.push(`onSourceReleased ran ${released.length} times, expected 1`)
  const shown = of(record, 'frame').some((event) => event.color === 'green' && (!unmount || event.t < unmount.t))
  if (!shown) failures.push('the sphere never reflected the green bake before the unmount')
  return failures
}

function releasedMidPrebuild(record, log) {
  const [unmount] = of(record, 'unmount')
  const released = of(record, 'released')
  log(`builds running at unmount ${unmount?.building}; onSourceReleased ${released.length} times with ${released.map((event) => event.building).join(', ')} builds running`)
  const failures = []
  if (!unmount || unmount.building < 1) failures.push('no build was running at the unmount, so the case shows nothing')
  if (released.length !== 1) failures.push(`onSourceReleased ran ${released.length} times, expected 1`)
  else if (released[0].building !== 0) failures.push(`onSourceReleased ran with ${released[0].building} builds still running`)
  return failures
}

function reveal(record, log) {
  const [loaded] = of(record, 'loaded')
  const [bake] = of(record, 'bake')
  const [image] = of(record, 'image')
  const before = of(record, 'frame').filter((event) => loaded && event.t <= loaded.t)
  const lastBefore = before.at(-1)
  log(`image at ${image?.t.toFixed(0)}, first bake at ${bake?.t.toFixed(0)}, loaded at ${loaded?.t.toFixed(0)}; last frame before load ${lastBefore?.color}`)
  const failures = []
  if (!loaded) failures.push('<Loading> never loaded')
  if (!bake) failures.push('never baked')
  if (loaded && bake && loaded.t < bake.t) failures.push('<Loading> loaded before the first bake')
  if (loaded && lastBefore?.color !== 'green') failures.push(`<Loading> loaded before a frame showed the bake (last frame ${lastBefore?.color ?? 'none'})`)
  return failures
}

function afterLoad(record, log) {
  const warnings = of(record, 'warn')
  const loads = of(record, 'onLoaded')
  const [second] = of(record, 'second')
  log(`${loads.length} onLoaded, ${warnings.length} warnings, second hook ${second ? 'mounted' : 'never mounted'}`)
  const failures = []
  if (!second) failures.push('the second hook never mounted')
  if (loads.length !== 1) failures.push(`onLoaded ran ${loads.length} times`)
  if (warnings.length > 0) failures.push(`warnings: ${warnings.map((event) => event.message).join(' | ')}`)
  return failures
}

// ── pipelines ────────────────────────────────────────────────────────

// What the sphere reflects at the end of each step: the source baked, or, for
// the room, anything lit.
const STEP_COLOURS = { texture: ['green', 'red', 'blue', 'blue'], static: ['green', 'red', 'blue', 'blue'] }

function pipelines(record, log, built, variant) {
  const frames = of(record, 'frame')
  // A static bake runs outside any frame (frame -1); frame 0 is the cold load, before the canvas has drawn.
  // three builds a mipmap pass at a texture's first upload, outside any material, so compileAsync cannot
  // build it ahead: a cube source's first bake built 'mipmap-rgba8unorm-srgb-2d-array' and
  // 'mipmap-rgba8unorm-2d-array' from WebGPUTexturePassUtils getTransferPipeline (pipelines:static, m2, 2026-12-16).
  const blocking = built.filter((pipeline) => pipeline.kind === 'blocking' && !pipeline.label?.startsWith('mipmap-') && (variant === 'static' ? pipeline.frame !== 0 : pipeline.frame > 0))
  const byStep = [0, 1, 2, 3].map((step) => {
    const inStep = new Set(frames.filter((event) => event.step === step).map((event) => event.n))
    return blocking.filter((pipeline) => inStep.has(pipeline.frame)).length
  })
  const textures = new Set(frames.filter((event) => event.texture >= 0).map((event) => event.texture))
  log(`blocking builds in armed frames by step [${byStep.join(' ')}]; environment textures seen ${textures.size}; colours ${summary(frames.map((event) => event.color))}`)
  const failures = []
  if (blocking.length > 0) failures.push(`${blocking.length} blocking builds in armed frames, by step [${byStep.join(' ')}]`)
  if (textures.size !== 1) failures.push(`${textures.size} environment textures across source changes at one face size`)
  if (frames.length < 60) failures.push(`${frames.length} armed frames recorded`)
  const ends = [0, 1, 2, 3].map((step) => frames.filter((event) => event.step === step).at(-1)?.color ?? 'none')
  const expected = STEP_COLOURS[variant]
  const wrong = ends.filter((colour, step) => (expected ? colour !== expected[step] : colour === 'black' || colour === 'none'))
  if (wrong.length > 0) failures.push(`the sphere reflected [${ends.join(' ')}] at the end of steps 0–3${expected ? `, expected [${expected.join(' ')}]` : ', never black'}`)
  return failures
}

// The last frames of each phase show what its bake reflects from +x and -x.
// three mirrors a cube texture made from images and not a cube render
// target (CubeTextureNode.js setupUV; flipEnvMap in extras/PMREMGenerator.js), and its
// own fromCubemap matches the bake for both (the atlas mode's cube and
// rt-cube cases). So the image cube, red on its +x face, reflects green
// from +x, and the room drawn with a red wall at +x reflects red.
function textureVariants(record, log) {
  const frames = of(record, 'frame')
  const settled = (phase) => frames.filter((event) => event.phase === phase && event.bakes > 0).slice(-10)
  const sides = (events) => summary(events.map((event) => `${event.positive}/${event.negative}`))
  const image = settled('image')
  const target = settled('target')
  log(`+x/-x by frame: cube texture ${sides(image)}; cube render target ${sides(target)}`)
  if (image.length < 10 || target.length < 10) return [`${image.length} and ${target.length} settled frames recorded, expected 10 each`]
  const failures = []
  if (!image.every((event) => event.positive === 'green' && event.negative === 'red')) failures.push(`the cube texture reflects ${sides(image)} from +x/-x, expected green/red`)
  if (!target.every((event) => event.positive === 'red' && event.negative === 'green')) failures.push(`a cube render target reflects ${sides(target)} from +x/-x, expected red/green`)
  return failures
}

/** The failure lines for one mode's record. */
export function judge(mode, record, built, log) {
  const [name, variant] = mode.split(':')
  const page = record.errors.map((error) => `page: ${error}`)
  switch (name) {
    case 'atlas': return [...page, ...atlas(record, log)]
    case 'live-rate': return [...page, ...liveRate(record, log, Number(variant))]
    case 'live-rest': return [...page, ...liveRest(record, log)]
    case 'live-throw': return [...page, ...liveThrow(record, log)]
    case 'frame-order': return [...page, ...frameOrder(record, log)]
    case 'swap': return [...page, ...sequence(record, log, ['blue', 'red', 'green'], 'green')]
    case 'drawn-first': return [...page, ...sequence(record, log, ['red', 'green'], 'green')]
    case 'siblings': return variant === 'fail'
      ? [...page, ...sequence(record, log, ['red'], 'red'), ...(of(record, 'error').length === 1 ? [] : [`${of(record, 'error').length} errors, expected 1`]), ...(of(record, 'onLoaded').length === 1 ? [] : ['<Loading> did not complete'])]
      : [...page, ...sequence(record, log, ['green', 'red'], 'red')]
    case 'strict': return [...page, ...strictOrPlain(record, log, true)]
    case 'plain': return [...page, ...strictOrPlain(record, log, false)]
    case 'released': return [...page, ...releasedMidPrebuild(record, log)]
    case 'reveal': return [...page, ...reveal(record, log)]
    case 'after-load': return [...page, ...afterLoad(record, log)]
    case 'pipelines': return [...page, ...pipelines(record, log, built, variant)]
    case 'variants': return [...page, ...textureVariants(record, log)]
    default: return [`no verdict for mode ${mode}`]
  }
}
