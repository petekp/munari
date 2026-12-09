import { describe, expect, it } from 'vitest'
import { judgeCardEntry } from './entryLooks.ts'

describe('judgeCardEntry', () => {
  it('passes a card that shows the page look and then the settled look', () => {
    const entry = judgeCardEntry({ name: 'card', changed: [0, 0, 900, 0, 400, 0, 0], fromSettled: [900, 900, 400, 400, 0, 0, 0] }, 1)
    expect(entry).toMatchObject({ looks: 2, firstChange: 2, settledAt: 4, settledOnFirstChange: false, fault: null })
  })

  it('reports a card whose first new look is the settled one', () => {
    const entry = judgeCardEntry({ name: 'card', changed: [0, 0, 900, 0, 0], fromSettled: [900, 900, 0, 0, 0] }, 1)
    expect(entry).toMatchObject({ looks: 1, settledOnFirstChange: true, fault: null })
  })

  it('fails a card that shows a third look between the page and the settled scene', () => {
    const entry = judgeCardEntry({ name: 'finish', changed: [0, 0, 900, 0, 300, 0, 200, 0], fromSettled: [900, 900, 500, 500, 200, 200, 0, 0] }, 1)
    expect(entry.looks).toBe(3)
    expect(entry.fault).toMatch(/3 looks/)
  })

  it('fails a card that never reaches its settled image', () => {
    const entry = judgeCardEntry({ name: 'card', changed: [0, 0, 900, 0], fromSettled: [900, 900, 5, 0].map(() => 7) }, 1)
    expect(entry.fault).toMatch(/never equals/)
  })

  it('ignores changes recorded before the press', () => {
    const entry = judgeCardEntry({ name: 'card', changed: [0, 500, 0, 900, 0], fromSettled: [900, 900, 900, 0, 0] }, 2)
    expect(entry).toMatchObject({ looks: 1, firstChange: 3, fault: null })
  })
})
