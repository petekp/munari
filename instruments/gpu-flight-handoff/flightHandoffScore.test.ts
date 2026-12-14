import { describe, expect, it } from 'vitest'
import { verifyCrumpleShadow, verifyLandingSwap, verifyLiftoffSwap, type HandoffFrame, type Presenter } from './flightHandoffScore'

describe('flightHandoffScore', () => {
  it('passes compact wad crumple shadow and rejects stale or missing crumple shadows', () => {
    expect(verifyCrumpleShadow(215.8, 201, 216).ok).toBe(true)
    expect(verifyCrumpleShadow(195, 201, 216).ok).toBe(false)
    expect(verifyCrumpleShadow(216, 214, 216).ok).toBe(false)
  })

  describe('verifyLiftoffSwap', () => {
    const rest = 183.9
    const card = 239.4
    const swapAt = 3
    const frames: HandoffFrame[] = Array.from({ length: 4 }, (_, i) => ({ index: i, pageFrame: i + 1, centerLuma: card, shadowStripLuma: rest }))
    const presenters = new Map<number, Presenter>(frames.map((_, i) => [i + 1, i < swapAt ? 'page' : 'canvas']))
    const withFrame = (at: number, change: Partial<HandoffFrame>) => frames.map((f, i) => (i === at ? { ...f, ...change } : f))
    const pressFrame = 1
    const judge = (recorded: readonly HandoffFrame[], log: ReadonlyMap<number, Presenter> = presenters) => verifyLiftoffSwap(recorded, log, pressFrame, card, rest)

    it('passes a resting page that swaps within tolerance and ignores the climb after it', () => {
      const climb: HandoffFrame = { index: 4, pageFrame: 5, centerLuma: card, shadowStripLuma: rest - 30 }
      const verdict = judge([...withFrame(swapAt, { shadowStripLuma: rest - 2 }), climb], new Map([...presenters, [5, 'canvas']]))
      expect(verdict.ok).toBe(true)
      expect(verdict.swapStep).toBeCloseTo(2, 5)
      expect(verdict.pageFrames).toBe(swapAt)
    })

    it('fails a doubled or dropped shadow on either side of the swap', () => {
      for (const at of [0, swapAt - 1, swapAt]) {
        expect(judge(withFrame(at, { shadowStripLuma: rest - 30 })).ok).toBe(false)
        expect(judge(withFrame(at, { shadowStripLuma: rest + 60 })).ok).toBe(false)
      }
    })

    it('fails a swap step above tolerance when both sides are near rest', () => {
      const stepped = frames.map((f, i) => ({ ...f, shadowStripLuma: i < swapAt ? rest + 4 : rest - 4 }))
      expect(judge(stepped).ok).toBe(false)
    })

    it('fails a blank card on either side of the swap', () => {
      expect(judge(withFrame(swapAt - 1, { centerLuma: 216 })).ok).toBe(false)
      expect(judge(withFrame(swapAt, { centerLuma: 216 })).ok).toBe(false)
    })

    it('judges the image showing the press frame and no image before it', () => {
      const beforeClock: HandoffFrame = { index: -1, pageFrame: null, centerLuma: 216.2, shadowStripLuma: 216.2 }
      expect(judge([beforeClock, ...frames]).ok).toBe(true)
      expect(judge([beforeClock, ...withFrame(0, { centerLuma: 216.2 })]).ok).toBe(false)
    })

    it('refuses a recording with no image of the press frame or an earlier one', () => {
      const verdict = judge(frames.slice(1))
      expect(verdict.ok).toBe(false)
      expect(verdict.refused).toBe(true)
      expect(verdict.reason).toContain('does not show page frames')
    })

    it('refuses a recording that skips the frame before or at the swap and passes consecutive frames', () => {
      const wide: HandoffFrame[] = Array.from({ length: 5 }, (_, i) => ({ index: i, pageFrame: i + 1, centerLuma: card, shadowStripLuma: rest }))
      const log = new Map<number, Presenter>(wide.map((_, i) => [i + 1, i < 3 ? 'page' : 'canvas']))
      expect(judge(wide, log).ok).toBe(true)
      for (const skipped of [1, 2, 3]) {
        const gapped = wide.filter((_, i) => i !== skipped)
        const verdict = judge(gapped, log)
        expect(verdict.ok).toBe(false)
        expect(verdict.refused).toBe(true)
        expect(verdict.reason).toContain('skipped')
      }
    })

    it('refuses a recording missing the first canvas image even when a later climbing image casts a darker shadow', () => {
      const climb: HandoffFrame = { index: 4, pageFrame: 5, centerLuma: card, shadowStripLuma: rest - 30 }
      const verdict = judge([...frames.slice(0, swapAt), climb], new Map([...presenters, [5, 'canvas']]))
      expect(verdict.ok).toBe(false)
      expect(verdict.refused).toBe(true)
    })

    it('fails a swap step above tolerance when both swap frames were recorded and another was skipped', () => {
      const stepped = frames.map((f, i) => ({ ...f, shadowStripLuma: i < swapAt ? rest + 4 : rest - 4 }))
      const verdict = judge(stepped.filter((_, i) => i !== 1))
      expect(verdict.ok).toBe(false)
      expect(verdict.refused).toBe(false)
      expect(verdict.reason).toContain('Shadow step at the swap')
    })

    it('fails, not refuses, a skipped recording whose recorded images show a blank card or a dropped shadow', () => {
      const wide: HandoffFrame[] = Array.from({ length: 5 }, (_, i) => ({ index: i, pageFrame: i + 1, centerLuma: card, shadowStripLuma: rest }))
      const log = new Map<number, Presenter>(wide.map((_, i) => [i + 1, i < 3 ? 'page' : 'canvas']))
      const gapped = wide.filter((_, i) => i !== 1)
      for (const change of [{ centerLuma: 216 }, { shadowStripLuma: rest + 30 }]) {
        const verdict = judge(gapped.map((f) => (f.index === 2 ? { ...f, ...change } : f)), log)
        expect(verdict.ok).toBe(false)
        expect(verdict.refused).toBe(false)
      }
    })

    it('refuses an unreadable clock or a recording without the press or the first canvas frame, and fails closed on an unmapped frame, a log with no canvas frame, or a return to the page', () => {
      for (const verdict of [judge(withFrame(1, { pageFrame: null })), judge(frames.slice(swapAt)), judge(frames.slice(0, swapAt))]) {
        expect(verdict.ok).toBe(false)
        expect(verdict.refused).toBe(true)
      }
      const unmapped = new Map(presenters)
      unmapped.delete(2)
      const returned: HandoffFrame = { index: 4, pageFrame: 5, centerLuma: card, shadowStripLuma: rest }
      for (const verdict of [
        judge(frames, unmapped),
        judge(frames, new Map(frames.map((f) => [f.pageFrame ?? 0, 'page'] as const))),
        judge([...frames, returned], new Map([...presenters, [5, 'page']])),
        judge(frames, new Map()),
      ]) {
        expect(verdict.ok).toBe(false)
        expect(verdict.refused).toBe(false)
      }
    })
  })

  describe('verifyLandingSwap', () => {
    const rest = 183.9
    const card = 239.4
    const descent = [-11, -9, -6.4, -4.8, -3.7, -2.8]
    const landing = (strips: readonly number[], swapAt: number, firstPageFrame = 1) => {
      const frames: HandoffFrame[] = strips.map((strip, i) => ({ index: i, pageFrame: firstPageFrame + i, centerLuma: card, shadowStripLuma: strip }))
      const presenters = new Map<number, Presenter>(strips.map((_, i) => [firstPageFrame + i, i < swapAt ? 'canvas' : 'page']))
      return { frames, presenters, endFrame: firstPageFrame + strips.length - 1 }
    }
    const clean = [...descent.map((d) => rest + d), rest - 0.1, rest - 0.1, rest - 0.1]
    const base = landing(clean, descent.length)
    const judge = (frames: readonly HandoffFrame[], presenters: ReadonlyMap<number, Presenter> = base.presenters, endFrame = base.endFrame) =>
      verifyLandingSwap(frames, presenters, endFrame, card, rest)
    const withStrip = (at: number, strip: number) => judge(base.frames.map((f, i) => (i === at ? { ...f, shadowStripLuma: strip } : f)))

    it('passes a descent that converges and swaps within tolerance, reporting the step', () => {
      const verdict = judge(base.frames)
      expect(verdict.ok).toBe(true)
      expect(verdict.refused).toBe(false)
      expect(verdict.swapStep).toBeCloseTo(2.7, 5)
      expect(verdict.maxPostSwapShadowDelta).toBeCloseTo(0.1, 5)
      expect(verdict.canvasFrames).toBe(descent.length)
      expect(verdict.pageFrames).toBe(3)
    })

    it('fails a doubled or dropped shadow on the first page frame, and a dropped one on the last canvas frame', () => {
      expect(withStrip(descent.length, rest - 30).ok).toBe(false)
      expect(withStrip(descent.length, rest + 30).ok).toBe(false)
      expect(withStrip(descent.length - 1, rest + 30).ok).toBe(false)
    })

    it('fails a blank card at the swap', () => {
      const blanked = base.frames.map((f, i) => (i === descent.length ? { ...f, centerLuma: 216 } : f))
      expect(judge(blanked).ok).toBe(false)
    })

    it('skips frames recorded before the presenter log starts', () => {
      const late = landing(clean, descent.length, 3)
      const early: HandoffFrame[] = [
        { index: -2, pageFrame: null, centerLuma: 220, shadowStripLuma: 241 },
        { index: -1, pageFrame: 2, centerLuma: 220, shadowStripLuma: 241 },
      ]
      expect(judge([...early, ...late.frames], late.presenters, late.endFrame).ok).toBe(true)
    })

    it('skips an unreadable image before the last canvas image and refuses one after it', () => {
      const unreadableAt = (at: number) => base.frames.map((f, i) => (i === at ? { ...f, pageFrame: null } : f))
      expect(judge(unreadableAt(2)).ok).toBe(true)
      const verdict = judge(unreadableAt(descent.length + 1))
      expect(verdict.ok).toBe(false)
      expect(verdict.refused).toBe(true)
    })

    it('refuses a recording that skips the last canvas frame, the first page frame, or a later one, or ends before the end frame', () => {
      for (const skipped of [descent.length - 1, descent.length, descent.length + 1]) {
        const verdict = judge(base.frames.filter((_, i) => i !== skipped))
        expect(verdict.ok).toBe(false)
        expect(verdict.refused).toBe(true)
        expect(verdict.reason).toContain('skipped')
      }
      const short = judge(base.frames.slice(0, -1))
      expect(short.ok).toBe(false)
      expect(short.refused).toBe(true)
    })

    it('passes main run 49297894485, whose recording skipped a frame only past its end frame', () => {
      const rows: [number, Presenter, number, number][] = [
        [20, 'canvas', 239.6, 229], [21, 'canvas', 239.6, 229], [22, 'canvas', 161.1, 239.4], [23, 'canvas', 181.9, 239.4],
        [24, 'canvas', 181.9, 239.4], [25, 'canvas', 183.9, 239.4], [26, 'canvas', 181.2, 239.4], [27, 'canvas', 181.2, 239.4],
        [28, 'page', 183.2, 239.4], [29, 'page', 183.2, 239.4], [30, 'page', 183.2, 239.4], [31, 'page', 183.2, 239.4],
        [33, 'page', 183.2, 239.4],
      ]
      const recorded: HandoffFrame[] = rows.map(([pageFrame, , strip, cardLuma], i) => ({ index: i + 2, pageFrame, centerLuma: cardLuma, shadowStripLuma: strip }))
      const log = new Map<number, Presenter>([...rows.map(([frame, presenter]) => [frame, presenter] as const), [32, 'page']])
      const verdict = verifyLandingSwap(recorded, log, 31, 239.4, 183.15)
      expect(verdict.ok).toBe(true)
      expect(verdict.pageFrames).toBe(4)

      const darkAfterEnd = recorded.map((f) => (f.pageFrame === 33 ? { ...f, shadowStripLuma: 150 } : f))
      expect(verifyLandingSwap(darkAfterEnd, log, 31, 239.4, 183.15).ok).toBe(false)
      expect(verifyLandingSwap(recorded, new Map([...log, [33, 'canvas']]), 31, 239.4, 183.15).ok).toBe(false)
    })

    it('refuses a recording missing the last canvas image even when an earlier descent image reads off rest', () => {
      const descending = base.frames.map((f, i) => (i === descent.length - 2 ? { ...f, centerLuma: 216 } : f))
      const verdict = judge(descending.filter((_, i) => i !== descent.length - 1))
      expect(verdict.ok).toBe(false)
      expect(verdict.refused).toBe(true)
    })

    it('fails a swap step above tolerance when both swap frames were recorded and another was skipped', () => {
      const verdict = judge(base.frames.map((f, i) => (i === descent.length ? { ...f, shadowStripLuma: rest + 4 } : f)).filter((_, i) => i !== descent.length + 1))
      expect(verdict.ok).toBe(false)
      expect(verdict.refused).toBe(false)
      expect(verdict.reason).toContain('Shadow step at the swap')
    })

    it('ignores a skipped frame before the last canvas image', () => {
      expect(judge(base.frames.filter((_, i) => i !== 2)).ok).toBe(true)
    })

    it('fails, not refuses, a skipped recording whose recorded images show a blank card or a dropped shadow', () => {
      const gapped = base.frames.filter((_, i) => i !== descent.length + 1)
      for (const change of [{ centerLuma: 216 }, { shadowStripLuma: rest + 30 }]) {
        const verdict = judge(gapped.map((f) => (f.index === descent.length + 2 ? { ...f, ...change } : f)))
        expect(verdict.ok).toBe(false)
        expect(verdict.refused).toBe(false)
      }
    })

    it('fails closed on an unmapped frame, a missing side, or a return to the canvas', () => {
      const unmapped = new Map(base.presenters)
      unmapped.delete(descent.length + 1)
      const allCanvas = landing(clean, clean.length)
      const allPage = landing(clean.map(() => rest), 0)
      const returned = new Map(base.presenters)
      returned.set(clean.length, 'canvas')
      for (const verdict of [
        judge(base.frames, unmapped),
        judge(allCanvas.frames, allCanvas.presenters, allCanvas.endFrame),
        judge(allPage.frames, allPage.presenters, allPage.endFrame),
        judge(base.frames, returned),
        judge(base.frames, new Map()),
      ]) {
        expect(verdict.ok).toBe(false)
        expect(verdict.refused).toBe(false)
      }
    })
  })
})
