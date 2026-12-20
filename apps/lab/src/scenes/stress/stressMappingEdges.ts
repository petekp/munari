// Stress mapping edges — where a card paints on the device pixel grid.
//
// Owns the page device pixel edges of a card block, the faults of a drawn frame against them,
// and the /gpu pixelGridSnap corner check.

import { type CanvasViewport } from '@petepetrash/munari'
import { matchDomPose, pixelGridSnap } from '@petepetrash/munari/gpu'
import { CARD_COLORS, CARD_HEIGHT, CARD_WIDTH } from './stressCard'
import { BLOCK_HEIGHT, BLOCK_INSET, BLOCK_WIDTH, MAP_EPSILON } from './stressMappingBase'
import { colorDistance } from './stressPixels'
import { type DeviceFrame, type Rgba } from './stressScenePixels'

export interface BlockEdges {
  readonly left: number
  readonly right: number
  readonly top: number
  readonly bottom: number
}

/** The device pixel columns and rows a page paints a block's edges on: the nearest device pixel to each CSS edge. */
export function pageEdges(cell: DOMRect, ratio: number): BlockEdges {
  const left = cell.left + BLOCK_INSET
  const top = cell.top + BLOCK_INSET
  return {
    left: Math.round(left * ratio),
    right: Math.round((left + BLOCK_WIDTH) * ratio),
    top: Math.round(top * ratio),
    bottom: Math.round((top + BLOCK_HEIGHT) * ratio),
  }
}

/** The faults of one card's drawn block against the page device pixels, or none. */
export function edgeFaults(frame: DeviceFrame, cell: DOMRect, index: number): string[] {
  const edges = pageEdges(cell, frame.ratio)
  const middleY = Math.round((edges.top + edges.bottom) / 2)
  const middleX = Math.round((edges.left + edges.right) / 2)
  const block = CARD_COLORS.before
  const card = [250, 250, 250]
  const inside = (pixel: Rgba) => pixel[3] === 255 && colorDistance(pixel, block) < colorDistance(pixel, card)
  const outside = (pixel: Rgba) => pixel[3] === 255 && colorDistance(pixel, card) < colorDistance(pixel, block)
  const reads: readonly (readonly [string, boolean])[] = [
    ['left edge column', inside(frame.at(edges.left, middleY))],
    ['column before left edge', outside(frame.at(edges.left - 1, middleY))],
    ['right edge column', inside(frame.at(edges.right - 1, middleY))],
    ['column after right edge', outside(frame.at(edges.right, middleY))],
    ['top edge row', inside(frame.at(middleX, edges.top))],
    ['row before top edge', outside(frame.at(middleX, edges.top - 1))],
    ['bottom edge row', inside(frame.at(middleX, edges.bottom - 1))],
    ['row after bottom edge', outside(frame.at(middleX, edges.bottom))],
  ]
  return reads.flatMap(([name, held]) => (held ? [] : [`card ${index} ${name} (edges ${edges.left}-${edges.right} x ${edges.top}-${edges.bottom} at ratio ${frame.ratio})`]))
}

/** The faults of one /gpu card's corner against the device pixel the page paints it on. */
export function snapFault(viewport: CanvasViewport, cell: DOMRect, label: string, index: number): string | null {
  const pose = matchDomPose(cell, viewport, [CARD_WIDTH, CARD_HEIGHT])
  const dpr = viewport.dpr
  const snap = pixelGridSnap({
    x: pose.x, y: pose.y, width: CARD_WIDTH, height: CARD_HEIGHT, mag: 1, viewW: viewport.width, viewH: viewport.height,
    viewLeft: viewport.left, viewTop: viewport.top, dpr, texelsX: Math.round(CARD_WIDTH * dpr), texelsY: Math.round(CARD_HEIGHT * dpr),
  })
  const localLeft = (viewport.width / 2 + (pose.x + snap.dx)) * dpr - (CARD_WIDTH * dpr * snap.sx) / 2
  const localTop = (viewport.height / 2 - (pose.y + snap.dy)) * dpr - (CARD_HEIGHT * dpr * snap.sy) / 2
  const pageLeft = Math.round(viewport.left * dpr) + localLeft
  const pageTop = Math.round(viewport.top * dpr) + localTop
  const wantLeft = Math.round(cell.left * dpr)
  const wantTop = Math.round(cell.top * dpr)
  const off = Math.abs(pageLeft - wantLeft) > MAP_EPSILON || Math.abs(pageTop - wantTop) > MAP_EPSILON
  return off ? `${label} card ${index}: corner at ${pageLeft.toFixed(4)}, ${pageTop.toFixed(4)} against page ${wantLeft}, ${wantTop}` : null
}
