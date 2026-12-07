import { describe, expect, it } from 'vitest'
import { selectionEdgeMask } from './selectionEdge.ts'

const area = { left: 0, top: 0, width: 40, height: 30 }
const marked = (mask: Uint8Array, width = area.width) => {
  const out: [number, number][] = []
  mask.forEach((value, i) => { if (value) out.push([i % width, Math.floor(i / width)]) })
  return out
}
const columnsOf = (mask: Uint8Array) => [...new Set(marked(mask).map(([x]) => x))].sort((a, b) => a - b)
const rowsOf = (mask: Uint8Array) => [...new Set(marked(mask).map(([, y]) => y))].sort((a, b) => a - b)

describe('selectionEdgeMask', () => {
  it('marks the column each line edge falls in, over the line box rows only', () => {
    const mask = selectionEdgeMask([{ left: 3.375, top: 2, right: 20.5, bottom: 6 }], area, 1, 1)
    expect(columnsOf(mask)).toEqual([3, 20])
    expect(rowsOf(mask)).toEqual([2, 3, 4, 5])
  })

  it('keeps an edge on a whole device pixel in the column it starts or ends', () => {
    expect(columnsOf(selectionEdgeMask([{ left: 4, top: 0, right: 12, bottom: 2 }], area, 1, 1))).toEqual([4, 11])
  })

  it('marks only the outer edges of a line made of several boxes, and each line on its own', () => {
    const mask = selectionEdgeMask([
      { left: 5, top: 0, right: 10, bottom: 4 },
      { left: 10, top: 0.5, right: 18, bottom: 3.5 },
      { left: 2, top: 4, right: 7, bottom: 8 },
    ], area, 1, 1)
    expect(marked(mask).filter(([, y]) => y < 4).map(([x]) => x).sort((a, b) => a - b)).toEqual([5, 5, 5, 5, 17, 17, 17, 17])
    expect([...new Set(marked(mask).filter(([, y]) => y >= 4).map(([x]) => x))].sort((a, b) => a - b)).toEqual([2, 6])
  })

  it('maps the edges to device pixels at a device scale of 2', () => {
    const mask = selectionEdgeMask([{ left: 3.375, top: 2, right: 10.25, bottom: 6 }], area, 2, 2)
    expect(columnsOf(mask)).toEqual([6, 20])
    expect(rowsOf(mask)).toEqual([4, 5, 6, 7, 8, 9, 10, 11])
  })

  it('runs serialized, reading no module scope', () => {
    const serialized: typeof selectionEdgeMask = new Function(`return (${selectionEdgeMask})`)()
    expect(columnsOf(serialized([{ left: 3.375, top: 2, right: 20.5, bottom: 6 }], area, 1, 1))).toEqual([3, 20])
  })
})
