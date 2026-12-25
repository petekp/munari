// Stress mapping checks gpu — the /gpu binding measurements and their verdicts.
//
// Owns the viewport, inverse, edge and pixelGridSnap reads on the /gpu canvas and the pixel
// ratio verdict that compares both bindings.

import { cameraDistance as gpuCameraDistance, getCanvasViewport as getGpuCanvasViewport, requestGpuFrame } from '@petepetrash/munari/gpu'
import { ARRANGEMENTS, GPU_ID, SETTLE_LIMIT_MS, viewportFault } from './stressMappingBase'
import { afterStep } from './stressGpuFrame'
import { snapFault } from './stressMappingEdges'
import { gpuLaws, lawFaults } from './stressMappingLaw'
import { checkEdges, rapidRefits, refitCount, type GpuFaults, type Rig, type RootFaults } from './stressMappingRig'
import { drawAndSnapshotGpu } from './stressScenePixels'

export async function measureGpuArrangement(rig: Rig, arrangementIndex: number, faults: GpuFaults): Promise<void> {
  const arrangement = rig.refit(arrangementIndex)
  if (!arrangement) return
  await rig.ctx.frames(2)
  await afterStep(GPU_ID, () => true)
  const fitted = await rig.ctx.until(() => rig.canvasFitFault() === null, SETTLE_LIMIT_MS)
  const label = `arrangement ${arrangementIndex}`
  const viewport = getGpuCanvasViewport(GPU_ID)
  const canvas = rig.ownCanvas()
  const fault = viewportFault(viewport, canvas, arrangement.fov, gpuCameraDistance)
  if (fault || !fitted) faults.viewport.push(`${label}: ${fault ?? `the canvas never took the arrangement box (${rig.canvasFitFault()})`}`)
  if (!viewport || !canvas) return
  faults.inverse.push(...lawFaults(gpuLaws(viewport), `/gpu ${label}`).inverse)
  requestGpuFrame(GPU_ID)
  const frame = await drawAndSnapshotGpu(GPU_ID, canvas)
  checkEdges(rig, frame, label, faults.edge)
  rig.records.forEach((_, index) => {
    const cell = rig.cells.current[index]?.getBoundingClientRect()
    const fault = cell && snapFault(viewport, cell, label, index)
    if (fault) faults.snap.push(fault)
  })
}

export async function measureGpu(rig: Rig, shown: boolean): Promise<GpuFaults> {
  const faults: GpuFaults = { viewport: [], inverse: [], edge: shown ? [] : [`cards not in the scene: ${rig.presentations.current.join(',')}`], snap: [] }
  await rapidRefits(rig, () => viewportFault(getGpuCanvasViewport(GPU_ID), rig.ownCanvas(), null, gpuCameraDistance), faults.viewport)
  for (let index = 0; index < ARRANGEMENTS.length && !rig.ctx.signal.aborted; index++) await measureGpuArrangement(rig, index, faults)
  return faults
}

export function reportGpu(rig: Rig, root: RootFaults, faults: GpuFaults, rootRatios: readonly number[], gpuRatios: readonly number[]): void {
  const { ctx, count } = rig
  const wrong = [...rootRatios, ...gpuRatios].filter((value) => value !== window.devicePixelRatio)
  const ratioHeld = root.ratio.length === 0 && wrong.length === 0 && gpuRatios.length > 0
  ctx.check('the viewport reports the window pixel ratio', ratioHeld, ratioHeld
    ? `viewport dpr and both useSurfaceDevicePixelRatio hooks read ${window.devicePixelRatio} (the gate fixes the window ratio, so a change of it is not exercised)`
    : `${[...root.ratio, ...wrong.map((value) => `hook read ${value}`), ...(gpuRatios.length === 0 ? ['/gpu hook never read'] : [])].slice(0, 4).join('; ')} against window ${window.devicePixelRatio}`)
  const viewportFaults = [...faults.viewport, ...faults.inverse]
  ctx.check('the /gpu viewport is the canvas rect and its camera distance after every refit', viewportFaults.length === 0, viewportFaults.length === 0
    ? `${refitCount(rig)} rapid refits and ${ARRANGEMENTS.length} settled arrangements, and the /gpu mapping functions invert`
    : viewportFaults.slice(0, 4).join('; '))
  ctx.check('a /gpu match-dom Surface paints its page box on the page device pixels', faults.edge.length === 0, faults.edge.length === 0
    ? `${count} cards, 8 edge reads each, ${ARRANGEMENTS.length} arrangements`
    : `${faults.edge.length} faults: ${faults.edge.slice(0, 3).join('; ')}`)
  ctx.check('pixelGridSnap lands a card corner on the device pixel the page paints', faults.snap.length === 0, faults.snap.length === 0
    ? `${count * ARRANGEMENTS.length} card corners`
    : `${faults.snap.length} faults: ${faults.snap.slice(0, 3).join('; ')}`)
}
