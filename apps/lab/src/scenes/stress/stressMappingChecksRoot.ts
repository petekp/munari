// Stress mapping checks root — the root binding measurements and their verdicts.
//
// Owns the settled and rapid refit reads on the root canvas, the marker readback, and the
// capture scale check.

import { cameraDistance, getCanvasViewport, planeToScreen, screenToPlane, type CanvasViewport } from '@petepetrash/munari'
import {
  ARRANGEMENTS, GRID_SHIFT_X, GRID_SHIFT_Y, isMarkerPixel, markersDrawn, nearestMarkerPixel, PINNED_RESOLUTIONS, ROOT_ID, scaleIs,
  SETTLE_LIMIT_MS, viewportFault, type Arrangement, type SceneApi,
} from './stressMappingBase'
import { lawFaults, markersFor, POINT_FRACTIONS, rootLaws } from './stressMappingLaw'
import { checkEdges, liveFov, rapidRefits, refitCount, type Rig, type RootFaults } from './stressMappingRig'
import { drawAndSnapshotRoot, type DeviceFrame } from './stressScenePixels'

/**
 * Draws the root scene until a frame shows the markers, or null once SETTLE_LIMIT_MS passes.
 * The canvas draws a new mesh with nothing until its pipelines are built (decisions.md #81):
 * on CI's SwiftShader runner (2026-12-20) the first draw after the markers mounted showed none,
 * only card pixels at all six aims, while the canvas, its buffer and the camera matched the box.
 */
async function drawMarkers(api: SceneApi, canvas: HTMLCanvasElement): Promise<DeviceFrame | null> {
  const until = performance.now() + SETTLE_LIMIT_MS
  let frame: DeviceFrame | null = null
  while (performance.now() < until) {
    frame = await drawAndSnapshotRoot(api.renderer, api.invalidate)
    if (frame && markersDrawn(frame, canvas.getBoundingClientRect())) return frame
  }
  return frame
}

export async function cameraSettled(rig: Rig, arrangement: Arrangement): Promise<boolean> {
  return rig.ctx.until(() => {
    const camera = rig.sceneApi.current?.camera()
    const canvas = rig.ownCanvas()
    return camera !== null && camera !== undefined && canvas !== null && rig.canvasFitFault() === null
      && Math.abs(camera.z - cameraDistance(canvas.getBoundingClientRect().height, arrangement.fov)) < 1e-3 && camera.fov === arrangement.fov
  }, SETTLE_LIMIT_MS)
}

export async function readMarkers(rig: Rig, api: SceneApi, viewport: CanvasViewport, label: string, into: string[]): Promise<void> {
  const placed = markersFor(viewport, { screenToPlane, planeToScreen })
  if (!await rig.showMarkers(placed.markers)) return void into.push(`${label}: the markers never reached the scene`)
  const frame = await drawMarkers(api, api.renderer.domElement)
  if (!frame) return void into.push(`${label}: no frame drew`)
  for (const aim of placed.aims) {
    const pixel = frame.atClient(aim.x, aim.y)
    if (isMarkerPixel(pixel, aim.marker.color)) continue
    into.push(`${label}: z ${aim.marker.z} aimed at (${aim.x.toFixed(2)}, ${aim.y.toFixed(2)}) read rgba(${pixel.join(', ')}), wanted ${aim.marker.color}; ${nearestMarkerPixel(frame, aim.x, aim.y, aim.marker.color)}`)
  }
}

export async function measureRootArrangement(rig: Rig, arrangementIndex: number, faults: RootFaults): Promise<void> {
  const arrangement = rig.refit(arrangementIndex)
  if (!arrangement) return
  await rig.ctx.frames(2)
  const settled = await cameraSettled(rig, arrangement)
  const label = `arrangement ${arrangementIndex}`
  const viewport = getCanvasViewport(ROOT_ID)
  const fault = viewportFault(viewport, rig.ownCanvas(), arrangement.fov, cameraDistance)
  if (fault || !settled) faults.viewport.push(`${label}: ${fault ?? `the canvas never took the arrangement box with its camera refit (${rig.canvasFitFault() ?? 'camera off'})`}`)
  if (!viewport) return
  if (viewport.dpr !== window.devicePixelRatio) faults.ratio.push(`${label}: viewport dpr ${viewport.dpr} against window ${window.devicePixelRatio}`)
  const laws = lawFaults(rootLaws(viewport), label)
  faults.inverse.push(...laws.inverse)
  faults.carry.push(...laws.carry)
  const api = rig.sceneApi.current
  if (!api) return
  await readMarkers(rig, api, viewport, label, faults.marker)
  if (!await rig.showMarkers([])) return void faults.edge.push(`${label}: the markers never left the scene`)
  checkEdges(rig, await drawAndSnapshotRoot(api.renderer, api.invalidate), label, faults.edge)
}

export async function measureRoot(rig: Rig): Promise<RootFaults> {
  const faults: RootFaults = { viewport: [], ratio: [], inverse: [], carry: [], marker: [], edge: [] }
  const shown = await rig.ctx.until(() => rig.presentations.current.every((presentation) => presentation === 'scene'), SETTLE_LIMIT_MS)
  if (!shown) faults.edge.push(`cards not in the scene: ${rig.presentations.current.join(',')}`)
  await rig.ctx.frames(3)
  await rapidRefits(rig, () => viewportFault(getCanvasViewport(ROOT_ID), rig.ownCanvas(), liveFov(rig), cameraDistance), faults.viewport)
  for (let index = 0; index < ARRANGEMENTS.length && !rig.ctx.signal.aborted; index++) await measureRootArrangement(rig, index, faults)
  return faults
}

export function reportRoot(rig: Rig, faults: RootFaults): void {
  const { ctx, count } = rig
  const verdict = (name: string, found: readonly string[], held: string) => ctx.check(name, found.length === 0, found.length === 0 ? held : `${found.length} faults: ${found.slice(0, 3).join('; ')}`)
  const arrangements = ARRANGEMENTS.length
  verdict('the viewport is the canvas rect and its camera distance after every refit', faults.viewport, `${refitCount(rig)} rapid refits and ${arrangements} settled arrangements read the canvas rect and cameraDistance`)
  verdict('screenToPlane and planeToScreen invert each other on live viewports', faults.inverse, `${arrangements} viewports, ${POINT_FRACTIONS.length} points on three planes`)
  verdict('carryToPlane keeps the screen position and texelDemand scales with the plane', faults.carry, `${arrangements} viewports, ${POINT_FRACTIONS.length} points on three planes`)
  verdict('a mesh placed by screenToPlane or planeToScreen draws under its screen point', faults.marker, `${arrangements * 6} markers on z 0 and a raised plane read back under their aim`)
  verdict('a match-dom Surface paints its page box on the page device pixels', faults.edge, `${count} cards, 8 edge reads each, ${arrangements} arrangements, grid shifted ${GRID_SHIFT_X}, ${GRID_SHIFT_Y} px`)
}

export async function measureCaptureScale(rig: Rig): Promise<void> {
  const { ctx, scale } = rig
  const faults: string[] = []
  const reported = await ctx.until(() => scale.current !== null, SETTLE_LIMIT_MS)
  if (!reported) faults.push('card 0 never reported a capture scale')
  else if (!scaleIs(scale.current, window.devicePixelRatio)) faults.push(`auto read ${scale.current?.join('x')} against ratio ${window.devicePixelRatio}`)
  for (const pinned of PINNED_RESOLUTIONS) {
    rig.setResolution(pinned)
    const followed = await ctx.until(() => scaleIs(scale.current, pinned), SETTLE_LIMIT_MS)
    if (!followed) faults.push(`resolution ${pinned} read ${scale.current?.join('x') ?? 'null'}`)
  }
  rig.setResolution(undefined)
  const returned = await ctx.until(() => scaleIs(scale.current, window.devicePixelRatio), SETTLE_LIMIT_MS)
  if (!returned) faults.push(`auto again read ${scale.current?.join('x') ?? 'null'}`)
  ctx.check('the capture scale follows the resolution and returns to the pixel ratio', faults.length === 0, faults.length === 0
    ? `auto read the ratio ${window.devicePixelRatio}, then ${PINNED_RESOLUTIONS.join(' and ')}, then auto again`
    : faults.join('; '))
}
