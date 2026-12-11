import { describe, expect, it } from 'vitest'
import { judgeBounce, judgeCardEntry, judgeTogether, type CardTrace } from './entryLooks.ts'

const trace = (looks: string, { withPage = false } = {}): CardTrace => {
  const before = { changed: 0, fromSettled: 900, fromBefore: 0, offBackground: 300, fromPage: 700 }
  const kinds = new Map([
    ['b', before],
    ['e', { changed: 0, fromSettled: 900, fromBefore: 300, offBackground: 0, fromPage: 600 }],
    ['p', { changed: 0, fromSettled: 400, fromBefore: 700, offBackground: 600, fromPage: 0 }],
    ['s', { changed: 0, fromSettled: 0, fromBefore: 900, offBackground: 900, fromPage: 400 }],
  ])
  const frames = [...looks].map(k => {
    const kind = kinds.get(k)
    if (!kind) throw new Error(`unknown look ${k}`)
    return kind
  })
  const counts = {
    name: 'card',
    changed: frames.map((f, i) => (i > 0 && frames[i - 1] !== f ? 500 : 0)),
    fromSettled: frames.map(f => f.fromSettled),
    fromBefore: frames.map(f => f.fromBefore),
    offBackground: frames.map(f => f.offBackground),
  }
  return withPage ? { ...counts, fromPage: frames.map(f => f.fromPage) } : counts
}

describe('judgeCardEntry', () => {
  it('passes the page look then the settled look on the page entry', () => {
    const entry = judgeCardEntry(trace('bbppss', { withPage: true }), 1, 'page')
    expect(entry).toMatchObject({ looks: 2, firstChange: 2, settledAt: 4, sequence: ['page', 'settled'], fault: null })
  })

  it('fails a third look between the page and the settled scene on the page entry', () => {
    expect(judgeCardEntry({ ...trace('bbppss', { withPage: true }), changed: [0, 0, 500, 300, 500, 0] }, 1, 'page').fault).toMatch(/3 looks/)
  })

  it('fails a first look other than the page look on the page entry', () => {
    expect(judgeCardEntry(trace('bbeess', { withPage: true }), 1, 'page').fault).toMatch(/first look after the press, image 2, is 600 px off/)
  })

  it('fails a card that never changes after the press on the page entry', () => {
    expect(judgeCardEntry(trace('ssssss', { withPage: true }), 1, 'page').fault).toMatch(/never changes/)
  })

  it('needs the page look to judge the page entry', () => {
    expect(() => judgeCardEntry(trace('bbppss'), 1, 'page')).toThrow(/page look/)
  })

  it('passes an empty frame before the settled look on the together entry', () => {
    expect(judgeCardEntry(trace('bbeess'), 1, 'together')).toMatchObject({ sequence: ['empty', 'settled'], fault: null })
  })

  it('fails a page look on the together entry', () => {
    expect(judgeCardEntry(trace('bbppss'), 1, 'together').fault).toMatch(/other/)
  })

  it('passes the previous tab held until the settled look on the previous entry', () => {
    expect(judgeCardEntry(trace('bbbbss'), 1, 'previous')).toMatchObject({ sequence: ['before', 'settled'], fault: null })
  })

  it('fails the previous tab coming back after the settled look', () => {
    expect(judgeCardEntry(trace('bbsbss'), 1, 'together').fault).toMatch(/settled > before/)
  })

  it('fails an empty frame on the previous entry', () => {
    expect(judgeCardEntry(trace('bbbess'), 1, 'previous').fault).toMatch(/empty/)
  })

  it('fails a card that never reaches its settled image', () => {
    expect(judgeCardEntry(trace('bbpp', { withPage: true }), 1, 'page').fault).toMatch(/never equals/)
  })

  it('ignores looks recorded before the press', () => {
    expect(judgeCardEntry(trace('pbbbss'), 2, 'previous')).toMatchObject({ sequence: ['before', 'settled'], fault: null })
  })
})

describe('judgeTogether', () => {
  const at = (settledAt: number) => ({ name: 'card', looks: 1, firstChange: settledAt, settledAt, sequence: [], fault: null })

  it('passes cards that settle on one image', () => {
    expect(judgeTogether([at(4), at(4)], 'together')).toBeNull()
  })

  it('fails cards that settle on different images unless the entry is page', () => {
    expect(judgeTogether([at(4), at(6)], 'previous')).toMatch(/4, 6/)
    expect(judgeTogether([at(4), at(6)], 'page')).toBeNull()
  })
})

describe('judgeBounce', () => {
  it('passes a region that returns to the image before the press', () => {
    expect(judgeBounce(trace('bbeebb'), 1, 'together')).toBeNull()
  })

  it('fails a region that ends off the image before the press', () => {
    expect(judgeBounce(trace('bbbbee'), 1, 'previous')).toMatch(/ends 300 px off/)
  })

  it('fails any other image on the previous entry', () => {
    expect(judgeBounce(trace('bbebbb'), 1, 'previous')).toMatch(/image 2/)
  })
})
