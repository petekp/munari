// Glass contact field — the panel's rounded-rect distance and its gradient on
// the CPU, for a scene that detects when something touches a panel.
//
// The law: the same field the shader evaluates per pixel (glassSdfNodes.ts),
// evaluated here once per object per frame, because contact is a sign change
// over time and a fragment shader has no memory of the last frame.

/**
 * The panel's rounded-rect distance, in JS. The same function the shader
 * evaluates per pixel — here it runs three times a frame, to answer "has
 * this bead touched yet". Contact detection belongs on the CPU: it is a
 * sign change over time, and a fragment shader has no memory of last frame.
 */
export function sdRoundRect(px: number, py: number, bx: number, by: number, r: number) {
  const dx = Math.abs(px) - bx + r
  const dy = Math.abs(py) - by + r
  return (
    Math.min(Math.max(dx, dy), 0) +
    Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) -
    r
  )
}

/** Its gradient — the outward direction, for placing the contact point. */
export function sdRoundRectGrad(px: number, py: number, bx: number, by: number, r: number) {
  const sx = Math.sign(px) || 1
  const sy = Math.sign(py) || 1
  const dx = Math.abs(px) - bx + r
  const dy = Math.abs(py) - by + r
  if (dx > 0 && dy > 0) {
    const l = Math.hypot(dx, dy) || 1
    return [(sx * dx) / l, (sy * dy) / l] as const
  }
  return dx > dy ? ([sx, 0] as const) : ([0, sy] as const)
}
