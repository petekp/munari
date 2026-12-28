// Drawn centre — where the user sees the middle of one element of a Surface's
// content, in client px.
//
// The law: the point comes from the mesh as it is drawn now, at the element's
// own uv, so it holds on a bent, turned or moving card. The last pressed point
// does not: the card can move after the press, and Tab focuses with no press.
//
// Ownership: each binding finds its mesh and its camera. Core stands the parked
// host at the answer (packages/core/src/pointer/selectPicker.ts).

import { rectIsMeasurable, sampleUvPosition } from '@munari/core'

interface DrawnMesh {
  readonly viewMapping?: {
    readonly uMin: number
    readonly uMax: number
    readonly vMin: number
    readonly vMax: number
    readonly clip: readonly [number, number, number, number]
  } | null
  readonly positions: ArrayLike<number>
  readonly uvs: ArrayLike<number>
  readonly indices: ArrayLike<number> | null
}

/**
 * The client point of `element`'s centre on the mesh that draws `root`, or null
 * behind the camera. `clipFromMesh` is column-major.
 */
export function drawnCentreOn(
  { positions, uvs, indices, viewMapping }: DrawnMesh,
  clipFromMesh: ArrayLike<number>,
  canvas: Element,
  root: Element,
  element: Element,
): { x: number; y: number } | null {
  const content = root.getBoundingClientRect()
  const view = canvas.getBoundingClientRect()
  if (!rectIsMeasurable(content) || !rectIsMeasurable(view)) return null
  const box = element.getBoundingClientRect()
  let u = (box.left + box.width / 2 - content.left) / content.width
  let v = 1 - (box.top + box.height / 2 - content.top) / content.height
  if (viewMapping) {
    const { uMin, uMax, vMin, vMax, clip } = viewMapping
    u = (u - uMin) / (uMax - uMin)
    v = (v - vMin) / (vMax - vMin)
    if (u < clip[0] || v < clip[1] || u > clip[2] || v > clip[3]) return null
  }
  const at = sampleUvPosition(positions, uvs, indices, u, v)
  if (!at) return null
  const clip = (row: number) =>
    (clipFromMesh[row] ?? 0) * at.x + (clipFromMesh[row + 4] ?? 0) * at.y +
    (clipFromMesh[row + 8] ?? 0) * at.z + (clipFromMesh[row + 12] ?? 0)
  const w = clip(3)
  if (w <= 0) return null
  return {
    x: view.left + ((clip(0) / w + 1) / 2) * view.width,
    y: view.top + ((1 - clip(1) / w) / 2) * view.height,
  }
}
