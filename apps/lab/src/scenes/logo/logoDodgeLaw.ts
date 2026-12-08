// The pointer dodge — how far a scene letter leans away from the pointer.
//
// The law: the lean is computed at full depth and the scene's spring chases
// it; the crossing progress scales only what the mesh shows, so a letter
// leans by nothing at progress 0, where the page takes it back.
//
// The fault it exists for: the spring chased a lean already scaled by the
// progress, lagged it, and still leaned when the page took the letter back.
// With the letters' tilt, squish and float at zero and their hops on whole
// pixels, gate:handoff-fidelity's scene/logo-still differed scene-to-page at
// delta 9 (DPR 1) and 14 (DPR 2); with the lean scaled after the spring, 15
// of 16 handoffs over two runs differed by at most 1, and one native DPR 2
// landing by 6 (2026-12-08).
//
// LetterDrive in logoScene.tsx runs the spring and applies the scale.

/** How far a letter centered at `b` leans away from the pointer, in CSS px,
 *  at full depth. Zero outside reach. */
export function dodgeOffset(
  pt: { x: number; y: number } | null,
  b: { cx: number; cy: number },
  dodge: number,
  fontPx: number,
): [number, number] {
  if (!pt || dodge <= 0) return [0, 0]
  const ox = b.cx - pt.x
  const oy = b.cy - pt.y
  const dist = Math.hypot(ox, oy)
  const reach = fontPx * 2.4
  if (dist <= 1 || dist >= reach) return [0, 0]
  const fall = 1 - dist / reach
  return [
    (ox / dist) * fall * fall * dodge,
    (oy / dist) * fall * fall * dodge,
  ]
}
