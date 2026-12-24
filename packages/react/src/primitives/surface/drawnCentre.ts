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
  readonly positions: ArrayLike<number>
  readonly uvs: ArrayLike<number>
  readonly indices: ArrayLike<number> | null
}

/**
 * The client point of `element`'s centre on the mesh that draws `root`, or null
 * behind the camera. `clipFromMesh` is column-major.
 */
export function drawnCentreOn(
  { positions, uvs, indices }: DrawnMesh,
  clipFromMesh: ArrayLike<number>,
  canvas: Element,
  root: Element,
  element: Element,
): { x: number; y: number } | null {
  const content = root.getBoundingClientRect()
  const view = canvas.getBoundingClientRect()
  if (!rectIsMeasurable(content) || !rectIsMeasurable(view)) return null
  const box = element.getBoundingClientRect()
  const u = (box.left + box.width / 2 - content.left) / content.width
  const v = 1 - (box.top + box.height / 2 - content.top) / content.height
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
