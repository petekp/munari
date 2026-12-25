// The lens attributes — the per-vertex slope and magnification a scene hands the
// fisheye lens material, as extra attributes 0 and 1. The scene fills both
// while it deforms the mesh and uploads them afterwards.

export interface LensAttributes {
  readonly slopes: Float32Array<ArrayBuffer>
  readonly lenses: Float32Array<ArrayBuffer>
}

/** The buffers `held` keeps, made again when the mesh's vertex count changes. */
export function lensAttributes(held: { current: LensAttributes | null }, vertexCount: number): LensAttributes {
  if (held.current === null || held.current.slopes.length !== vertexCount) {
    held.current = { slopes: new Float32Array(vertexCount), lenses: new Float32Array(vertexCount) }
  }
  return held.current
}
