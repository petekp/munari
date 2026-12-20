// Stress tile grid — where a section's square tiles stand on an orthographic
// canvas, and where they read on the page.
//
// The law: an orthographic camera at zoom 1 maps one world unit to one CSS
// pixel, so a tile at world (x, y) over a full-viewport canvas sits at the
// canvas center plus (x, -y) in client coordinates. A section that places its
// tiles with `tilePosition` reads them back with `tileCenter` and cannot
// disagree about where a tile is.
//
// Ownership: the section owns the camera and the canvas rect; this module
// owns the arithmetic.

const TILE_STEP = 80
const TILE_COLUMNS = 6

export function tilePosition(index: number): [number, number, number] {
  const column = index % TILE_COLUMNS
  const row = Math.floor(index / TILE_COLUMNS)
  return [(column - (TILE_COLUMNS - 1) / 2) * TILE_STEP, -row * TILE_STEP, 0]
}

/** The client point of tile `index`'s center on a canvas whose box is `rect`. */
export function tileCenter(index: number, rect: DOMRect) {
  const [x, y] = tilePosition(index)
  return { x: rect.left + rect.width / 2 + x, y: rect.top + rect.height / 2 - y }
}
