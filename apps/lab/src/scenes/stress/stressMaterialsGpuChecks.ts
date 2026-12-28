// Stress materials (/gpu) checks — each check of the section, run against the rig.
//
// Owns the unlit baseline, the material storm, the settled-pixel checks, the texture, video, LTC and key light checks, and the device check.

import { importExternalVideoTexture, loadLtcTable, requestGpuFrame, type SurfaceFinish } from '@petepetrash/munari/gpu'
import { checkFaults, checkOutcome } from './stressFaults'
import { type StressSectionProps } from './stressHarness'
import { colorDistance, drewColor } from './stressPixels'
import { BLUE, CANVAS_ID, CENTER_SAMPLE, CHANGE_MARGIN, DRAW_LIMIT_MS, EXACT_COLOR_DISTANCE, FRAMES_PER_ROUND, GREEN, KEY_DIM, KEY_LIT_CHANNEL, KEY_RESPONSE_MARGIN, LTC_FORMAT, LTC_SIZE, RED, ROUNDS_PER_PRESSURE, SCENE_LIMIT_MS, VIDEO_GREEN, VIDEO_READY_LIMIT_MS } from './stressMaterialsGpuConstants'
import { DATA_CELL, DOM_CELL, DRIVER_CELL, FINISH_VARIANTS, MANIFEST_VARIANTS, UNLIT, VARIANT_CELLS, VARIANTS, SHORT_ATTRIBUTES_CELL, VIDEO_CELL, WITHHELD_ATTRIBUTES_CELL, type Variant } from './stressMaterialsGpuVariants'
import { allInScene, centerDrawn, describe, largestMove, meanMove, readCellGrids, readCells, readCenter, readsAs, readUntil, solidTexels, startVideo, type CellSamples, type Rig, type UnlitBaseline } from './stressMaterialsGpuRig'

export async function checkUnlitBaseline(rig: Rig): Promise<UnlitBaseline | null> {
  const { ctx } = rig
  const unlit = await ctx.until(() => allInScene(rig), SCENE_LIMIT_MS)
  const first = unlit ? await readCells(rig) : null
  const second = unlit ? await readCells(rig) : null
  const drift = first && second ? Math.max(...first.map((cell, index) => largestMove(cell, second[index] ?? cell))) : Infinity
  checkOutcome(ctx, 'every Surface draws unlit before any material is assigned', unlit && first !== null,
    `${VARIANT_CELLS} Surfaces in the scene, drift between two unlit reads ${drift.toFixed(1)}`, () => 'the unlit draw never reached the scene or never drew')
  return first ? { samples: first, drift } : null
}

const UNFIT_READS = 3

const UNFIT_CHECKS = [
  { cell: WITHHELD_ATTRIBUTES_CELL, check: 'a manifest whose vertex attributes were never set keeps its page, draws nothing and refuses' },
  { cell: SHORT_ATTRIBUTES_CELL, check: 'a manifest whose vertex attributes are one vertex short keeps its page, draws nothing and refuses' },
] as const

export async function checkUnfitAttributes(rig: Rig) {
  const { ctx, statuses } = rig
  // Runs once the fisheyeLens variant draws with both attributes set: its pipeline
  // then exists, and its draw has bound vertex buffers 2 and 3 in the pass the
  // unfit cells would read.
  const lensCell = VARIANTS.findIndex((variant) => variant.name === 'fisheyeLens')
  const reads: (readonly CellSamples[] | null)[] = []
  for (let read = 0; read < UNFIT_READS; read++) {
    reads.push(await readCells(rig))
    await ctx.frames(4)
  }
  const lensDrew = reads.every((read) => read !== null && centerDrawn(read[lensCell] ?? []))
  for (const { cell, check } of UNFIT_CHECKS) {
    const drew = reads.some((read) => read === null || centerDrawn(read[cell] ?? []))
    const status = statuses.current[cell]
    const last = reads.at(-1)?.[cell] ?? []
    const found = `presentation ${status?.presentation ?? 'none'}, reason ${status?.reason ?? 'none'}, centre ${describe(last[CENTER_SAMPLE] ?? [])}, fisheyeLens variant ${lensDrew ? 'drew' : 'did not draw'} in ${UNFIT_READS} reads`
    checkOutcome(ctx, check, lensDrew && !drew && status?.presentation === 'page' && status.reason === 'material-attributes-missing', found, () => found)
  }
}

export async function runStorm(rig: Rig) {
  const { ctx, refusals, setAssignment } = rig
  const rounds = ROUNDS_PER_PRESSURE * ctx.pressure
  for (let round = 1; round <= rounds && !ctx.signal.aborted; round++) {
    setAssignment(VARIANTS.map((_, cell) => VARIANTS[(cell + round) % VARIANT_CELLS] ?? UNLIT))
    await ctx.frames(FRAMES_PER_ROUND)
  }
  checkOutcome(ctx, 'no material is refused while Surfaces switch material every few frames', refusals.current.size === 0,
    `${rounds} rounds over ${VARIANT_CELLS} Surfaces`, () => `cells ${[...refusals.current].join(', ')} reported material-unavailable`)
}

export async function checkSettledMaterials(rig: Rig, unlit: UnlitBaseline) {
  const { ctx, statuses, setAssignment } = rig
  setAssignment(VARIANTS)
  const settled = await ctx.until(() => allInScene(rig) && statuses.current.slice(0, VARIANT_CELLS).every((status) => status?.reason !== 'material-unavailable'), SCENE_LIMIT_MS)
  checkOutcome(ctx, 'every Surface settles on the last material it was given', settled,
    `${VARIANT_CELLS} Surfaces in the scene with no refusal`, () => `reasons ${[...new Set(statuses.current.map((status) => status?.reason ?? 'none'))].join(', ')}`)
  const threshold = unlit.drift + CHANGE_MARGIN
  const unchanged = new Set<number>([...VARIANTS.keys()].filter((cell) => !VARIANTS[cell]?.drawsNothingUndriven))
  const deadline = performance.now() + DRAW_LIMIT_MS
  // The first read after a material change can differ from the unlit draw
  // and still be wrong: on native the manifest cells read a translucent grey
  // there (m2, 2026-12-20). A cell counts once two reads in a row differ,
  // which skips one such read; the rule does not check the colour is right.
  const differs = (read: readonly CellSamples[] | null, cell: number) =>
    read !== null && centerDrawn(read[cell] ?? []) && largestMove(read[cell] ?? [], unlit.samples[cell] ?? []) > threshold
  let samples: readonly CellSamples[] | null = null
  while (unchanged.size > 0 && performance.now() < deadline && !ctx.signal.aborted) {
    const previous = samples
    samples = await readCells(rig)
    for (const cell of [...unchanged]) {
      if (differs(previous, cell) && differs(samples, cell)) unchanged.delete(cell)
    }
  }
  const stuck = (kind: Variant['kind']) => [...unchanged].filter((cell) => VARIANTS[cell]?.kind === kind).map((cell) =>
    `${VARIANTS[cell]?.name} ${describe(samples?.[cell]?.[CENTER_SAMPLE] ?? [])} vs ${describe(unlit.samples[cell]?.[CENTER_SAMPLE] ?? [])} reason ${statuses.current[cell]?.reason ?? 'none'}`)
  const stuckManifests = stuck('manifest')
  const stuckFinishes = stuck('finish')
  const drawnManifests = MANIFEST_VARIANTS.filter((variant) => !variant.drawsNothingUndriven).length
  checkOutcome(ctx, 'every manifest material draws pixels that differ from the unlit draw', samples !== null && stuckManifests.length === 0,
    `${drawnManifests} manifests moved a sample by more than ${threshold.toFixed(1)}`, () => `unchanged: ${stuckManifests.join(', ')}`)
  checkOutcome(ctx, 'every finish preset draws pixels that differ from the unlit draw', samples !== null && stuckFinishes.length === 0,
    `${FINISH_VARIANTS.length} finishes moved a sample by more than ${threshold.toFixed(1)}`, () => `unchanged: ${stuckFinishes.join(', ')}`)
}

export async function checkManifestDriver(rig: Rig) {
  const { ctx } = rig
  const foilCell = MANIFEST_VARIANTS.findIndex((variant) => variant.name === 'foil')
  const viaProp = await readCenter(rig, foilCell)
  const viaDriver = await readCenter(rig, DRIVER_CELL)
  const distance = viaProp && viaDriver ? colorDistance(viaProp, viaDriver) : Infinity
  checkOutcome(ctx, 'a manifest driver draws what the same manifest draws through the material prop', distance < EXACT_COLOR_DISTANCE,
    `the foil cell and the driver cell read ${viaDriver ? describe(viaDriver) : 'nothing'}`,
    () => `material prop ${viaProp ? describe(viaProp) : 'no read'}, driver ${viaDriver ? describe(viaDriver) : 'no read'}`)
}

export async function checkDataTexture(rig: Rig) {
  const { ctx, dataTexture } = rig
  dataTexture.update(2, 2, solidTexels(RED))
  requestGpuFrame(CANVAS_ID)
  const dataRed = await readUntil(rig, DATA_CELL, RED)
  dataTexture.update(2, 2, solidTexels(BLUE))
  requestGpuFrame(CANVAS_ID)
  const dataBlue = await readUntil(rig, DATA_CELL, BLUE)
  const redThenBlue = dataRed !== null && dataBlue !== null && drewColor(dataRed, RED, BLUE) && drewColor(dataBlue, BLUE, RED)
  ctx.check('a data texture the shader samples reads back the bytes it was given, then the new ones', redThenBlue && readsAs(dataRed, RED) && readsAs(dataBlue, BLUE),
    `first ${dataRed ? describe(dataRed) : 'no read'} for ${describe(RED)}, then ${dataBlue ? describe(dataBlue) : 'no read'} for ${describe(BLUE)}`)
}

export async function checkDomTexture(rig: Rig) {
  const { ctx, domHandles } = rig
  const domReady = await ctx.until(() => domHandles.current?.ready() === true, DRAW_LIMIT_MS)
  if (domReady) domHandles.current?.refresh()
  const domPixel = domReady ? await readUntil(rig, DOM_CELL, GREEN) : null
  checkOutcome(ctx, 'a DOM texture the shader samples reads back the DOM it captured', readsAs(domPixel, GREEN),
    `read ${domPixel ? describe(domPixel) : 'no frame'} for ${describe(GREEN)}`,
    () => (domReady ? `read ${domPixel ? describe(domPixel) : 'no frame'} for ${describe(GREEN)}` : `the texture was not ready in ${DRAW_LIMIT_MS} ms`))
}

export async function checkExternalVideo(rig: Rig) {
  const { ctx, renderer, video } = rig
  const fixture = startVideo()
  video.current = fixture
  const videoReady = await ctx.until(() => fixture.video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA, VIDEO_READY_LIMIT_MS)
  const imported = videoReady ? importExternalVideoTexture(renderer.device, fixture.video) : null
  const importedNothing = importExternalVideoTexture(renderer.device, null)
  const importedUnready = importExternalVideoTexture(renderer.device, document.createElement('video'))
  checkOutcome(ctx, 'an external video imports from a live source and from nothing', videoReady && imported !== null && importedNothing === null && importedUnready === null,
    `live source ${imported ? 'imported' : 'refused'}, null ${importedNothing ? 'imported' : 'refused'}, unready video ${importedUnready ? 'imported' : 'refused'}`,
    () => (videoReady
      ? `live source ${imported ? 'imported' : 'refused'}, null ${importedNothing ? 'imported' : 'refused'}, unready video ${importedUnready ? 'imported' : 'refused'}`
      : `the generated video never reached a frame in ${VIDEO_READY_LIMIT_MS} ms`))
  requestGpuFrame(CANVAS_ID)
  const videoPixel = videoReady ? await readUntil(rig, VIDEO_CELL, VIDEO_GREEN) : null
  checkOutcome(ctx, 'an external video slot draws the video', readsAs(videoPixel, VIDEO_GREEN),
    `read ${videoPixel ? describe(videoPixel) : 'no frame'} for ${describe(VIDEO_GREEN)}`,
    () => (videoReady ? `read ${videoPixel ? describe(videoPixel) : 'no frame'} for ${describe(VIDEO_GREEN)}` : 'no video frame to draw'))
  fixture.stop()
  video.current = null
}

export async function checkLtcTables(ctx: StressSectionProps['ctx']) {
  const tables = await Promise.all([loadLtcTable(1), loadLtcTable(2)])
  const faults = tables.flatMap((table, slot) => {
    const found: string[] = []
    if (table.width !== LTC_SIZE || table.height !== LTC_SIZE) found.push(`table ${slot + 1} is ${table.width}x${table.height}`)
    if (table.format !== LTC_FORMAT) found.push(`table ${slot + 1} is ${table.format}`)
    if (table.data.byteLength !== table.bytesPerRow * table.height) found.push(`table ${slot + 1} holds ${table.data.byteLength} bytes for ${table.bytesPerRow * table.height}`)
    return found
  })
  checkFaults(ctx, 'the LTC tables have the documented shape', faults, `two ${LTC_SIZE}x${LTC_SIZE} ${LTC_FORMAT} tables`)
}

// A finish answers the key over its whole cell only through a diffuse body. A
// metal or a black gloss reflects the key as one highlight, and a full
// transmission shows the backdrop through it; either can fall outside the
// cell, so none of them is held to answering a dimmed key.
function diffuseBody(finish: SurfaceFinish | undefined): boolean {
  const isOpaqueNonmetal = (1 - (finish?.metalness ?? 0)) * (1 - (finish?.transmission?.amount ?? 0)) > 0
  const isNearBlack = !!finish?.color && brightestChannel(finish.color) < KEY_LIT_CHANNEL
  return isOpaqueNonmetal && !isNearBlack
}

function brightestChannel(hex: string): number {
  return Math.max(...[1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16)))
}

export async function checkKeyLight(rig: Rig) {
  const { ctx, light } = rig
  const litCells = VARIANTS.flatMap((variant, cell) => (variant.kind === 'finish' && diffuseBody(variant.finish) ? [cell] : []))
  const first = await readCellGrids(rig, litCells)
  await ctx.frames(4)
  const before = await readCellGrids(rig, litCells)
  const drift = litCells.map((_, index) => meanMove(first?.[index] ?? [], before?.[index] ?? []))
  light.set(KEY_DIM)
  const deadline = performance.now() + DRAW_LIMIT_MS
  let after: readonly CellSamples[] | null = null
  let movedBy: number[] = []
  let unanswered: number[] = litCells
  while (unanswered.length > 0 && performance.now() < deadline && !ctx.signal.aborted) {
    await ctx.frames(4)
    after = await readCellGrids(rig, litCells)
    movedBy = litCells.map((_, index) => meanMove(before?.[index] ?? [], after?.[index] ?? []))
    unanswered = litCells.filter((_, index) => !((movedBy[index] ?? 0) > (drift[index] ?? 0) + KEY_RESPONSE_MARGIN))
  }
  const read = first !== null && before !== null && after !== null
  const summary = `${litCells.length - unanswered.length} of ${litCells.length} key-lit finishes moved their cell's mean by more than their drift plus ${KEY_RESPONSE_MARGIN}; smallest move ${Math.min(...movedBy).toFixed(2)}`
  checkOutcome(ctx, 'dimming the key light changes every key-lit finish', read && unanswered.length === 0, summary,
    () => (read ? `${summary}; unchanged: ${unanswered.map((cell) => {
      const index = litCells.indexOf(cell)
      return `${VARIANTS[cell]?.name} ${(movedBy[index] ?? 0).toFixed(2)} (drift ${(drift[index] ?? 0).toFixed(2)})`
    }).join(', ')}` : 'no frame to read'))
}

export function checkDevice({ ctx, renderer, deviceErrors }: Rig) {
  const rejected = [...renderer.validationErrors, ...deviceErrors.current]
  checkOutcome(ctx, 'the device reports no error through the whole run', rejected.length === 0,
    'no validation error and no uncapturederror', () => `${rejected.length} errors, first: ${rejected[0]?.slice(0, 160)}`)
}
