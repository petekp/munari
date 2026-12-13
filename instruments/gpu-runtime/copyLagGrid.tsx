// Copy lag grid — an element whose copy takes longer than a frame to build,
// and a loop that changes it on every frame, so no copy of it can finish
// while the loop runs (decisions/element-copy.md #123).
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

/** Recolors the grid's first cell on every frame until the returned stop runs. */
export function churnEveryFrame(grid: HTMLElement): () => void {
  const first = grid.firstElementChild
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

export interface CopyBehindChange { readonly behind: boolean; readonly at: number }

/** Appends a change when `behind` differs from the last one recorded. */
export function recordCopyBehind(changes: CopyBehindChange[], behind: boolean): void {
  if (behind !== (changes.at(-1)?.behind ?? false)) changes.push({ behind, at: performance.now() })
}
