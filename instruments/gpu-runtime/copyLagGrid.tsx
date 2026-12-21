// Copy lag grid — an element whose copy takes longer than a frame to build,
// and a loop that changes it on every frame, so no copy of it can finish
// while the loop runs, or a single change, whose copy takes one build
// (decisions/element-copy.md #123).
//
// `copyLagCheck.mjs` checks that the scene keeps the last finished copy
// and that the status says the copy is behind.

/** Cells in the grid: with the grid and its wrapper, under ELEMENT_COPY_LIMIT (1,900). */
const LAG_CELLS = 1_800
const CELL_PX = 6

const cellColor = (hue: number) => `hsl(${hue % 360} 60% 55%)`

export function LagGrid({ id }: { readonly id: string }) {
  return (
    <div id={id} style={{ width: 320, lineHeight: 0, background: '#fff' }}>
      {Array.from({ length: LAG_CELLS }, (_, index) => (
        <span key={index} style={{ display: 'inline-block', width: CELL_PX, height: CELL_PX, background: cellColor(index * 7) }} />
      ))}
    </div>
  )
}

/** Recolors the first cell of the grid with id `gridId` on every frame until the returned stop runs. */
export function churnEveryFrame(gridId: string): () => void {
  const first = document.getElementById(gridId)?.firstElementChild
  if (!(first instanceof HTMLElement)) throw new Error('The lag grid has no cells')
  let step = 0
  let frame = 0
  const recolor = () => {
    first.style.background = cellColor(step++ * 37)
    frame = requestAnimationFrame(recolor)
  }
  frame = requestAnimationFrame(recolor)
  return () => cancelAnimationFrame(frame)
}

/** Recolors the first cell of the grid with id `gridId` once, to a hue the page has not drawn it in. */
export function recolorOnce(gridId: string): void {
  const first = document.getElementById(gridId)?.firstElementChild
  if (!(first instanceof HTMLElement)) throw new Error('The lag grid has no cells')
  first.style.background = cellColor(180)
}

/** What the scene held in the task the status changed: an ElementSurface's canvas pixel at the churned cell, or a capture's frame. */
export type SceneAtChange =
  | { readonly drawn: readonly number[]; readonly wanted: readonly number[] }
  | { readonly frameRevision: number | null }

export interface CopyBehindChange { readonly behind: boolean; readonly at: number; readonly scene: SceneAtChange }

/** Appends a change when `behind` differs from the last one recorded, with what `readScene` says the scene held then. */
export function recordCopyBehind(changes: CopyBehindChange[], behind: boolean, readScene: () => SceneAtChange): void {
  if (behind !== (changes.at(-1)?.behind ?? false)) changes.push({ behind, at: performance.now(), scene: readScene() })
}

const sampler = document.createElement('canvas').getContext('2d', { willReadFrequently: true })

/** The first cell's own color in the grid `gridId` names, and the pixel under its middle on the canvas of the SurfaceCanvas that holds the grid, read now. */
export function churnedCellInScene(gridId: string): SceneAtChange {
  const grid = document.getElementById(gridId)
  const cell = grid?.firstElementChild
  const canvas = grid?.closest('div:has(> canvas)')?.querySelector(':scope > canvas')
  if (!(cell instanceof HTMLElement) || !(canvas instanceof HTMLCanvasElement) || !sampler) return { drawn: [], wanted: [] }
  const wanted = (getComputedStyle(cell).backgroundColor.match(/\d+/g) ?? []).slice(0, 3).map(Number)
  const box = cell.getBoundingClientRect()
  const rect = canvas.getBoundingClientRect()
  const x = Math.floor((box.left + box.width / 2 - rect.left) * canvas.width / rect.width)
  const y = Math.floor((box.top + box.height / 2 - rect.top) * canvas.height / rect.height)
  sampler.clearRect(0, 0, 1, 1)
  sampler.drawImage(canvas, x, y, 1, 1, 0, 0, 1, 1)
  return { drawn: Array.from(sampler.getImageData(0, 0, 1, 1).data), wanted }
}
