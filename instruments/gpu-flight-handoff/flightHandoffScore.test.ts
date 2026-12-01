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

    it('fails when no image shows the press frame or an earlier one', () => {
      const verdict = judge(frames.slice(1))
      expect(verdict.ok).toBe(false)
      expect(verdict.reason).toContain('does not show page frames')
    })

    it('fails when the recording skips the frame before or at the swap and passes consecutive frames', () => {
      const wide: HandoffFrame[] = Array.from({ length: 5 }, (_, i) => ({ index: i, pageFrame: i + 1, centerLuma: card, shadowStripLuma: rest }))
      const log = new Map<number, Presenter>(wide.map((_, i) => [i + 1, i < 3 ? 'page' : 'canvas']))
      expect(judge(wide, log).ok).toBe(true)
      for (const skipped of [1, 2, 3]) {
        const gapped = wide.filter((_, i) => i !== skipped)
        const verdict = judge(gapped, log)
        expect(verdict.ok).toBe(false)
        expect(verdict.reason).toContain('skipped')
      }
    })

    it('fails closed on an unreadable clock, an unmapped frame, a missing side, or a return to the page', () => {
      expect(judge(withFrame(1, { pageFrame: null })).ok).toBe(false)
      const unmapped = new Map(presenters)
      unmapped.delete(2)
      expect(judge(frames, unmapped).ok).toBe(false)
      expect(judge(frames.slice(0, swapAt)).ok).toBe(false)
      expect(judge(frames.slice(swapAt)).ok).toBe(false)
      const returned: HandoffFrame = { index: 4, pageFrame: 5, centerLuma: card, shadowStripLuma: rest }
      expect(judge([...frames, returned], new Map([...presenters, [5, 'page']])).ok).toBe(false)
      expect(judge(frames, new Map()).ok).toBe(false)
    })
  })

  describe('verifyLandingSwap', () => {
    const rest = 183.9
    const card = 239.4
    const descent = [-11, -9, -6.4, -4.8, -3.7, -2.8]
    const landing = (strips: readonly number[], swapAt: number, firstPageFrame = 1) => {
      const frames: HandoffFrame[] = strips.map((strip, i) => ({ index: i, pageFrame: firstPageFrame + i, centerLuma: card, shadowStripLuma: strip }))
      const presenters = new Map<number, Presenter>(strips.map((_, i) => [firstPageFrame + i, i < swapAt ? 'canvas' : 'page']))
      return { frames, presenters }
    }
    const clean = [...descent.map((d) => rest + d), rest - 0.1, rest - 0.1, rest - 0.1]

    it('passes a descent that converges and swaps within tolerance, reporting the step', () => {
      const { frames, presenters } = landing(clean, descent.length)
      const verdict = verifyLandingSwap(frames, presenters, card, rest)
      expect(verdict.ok).toBe(true)
      expect(verdict.swapStep).toBeCloseTo(2.7, 5)
      expect(verdict.maxPostSwapShadowDelta).toBeCloseTo(0.1, 5)
      expect(verdict.canvasFrames).toBe(descent.length)
      expect(verdict.pageFrames).toBe(3)
    })

    it('fails a doubled shadow on the first page frame', () => {
      const strips = [...clean]
      strips[descent.length] = rest - 30
      const { frames, presenters } = landing(strips, descent.length)
      expect(verifyLandingSwap(frames, presenters, card, rest).ok).toBe(false)
    })

    it('fails a dropped shadow on the first page frame or on the last canvas frame', () => {
      const droppedPage = [...clean]
      droppedPage[descent.length] = rest + 30
      const page = landing(droppedPage, descent.length)
      expect(verifyLandingSwap(page.frames, page.presenters, card, rest).ok).toBe(false)

      const droppedCanvas = [...clean]
      droppedCanvas[descent.length - 1] = rest + 30
      const canvas = landing(droppedCanvas, descent.length)
      expect(verifyLandingSwap(canvas.frames, canvas.presenters, card, rest).ok).toBe(false)
    })

    it('fails a blank card at the swap', () => {
      const { frames, presenters } = landing(clean, descent.length)
      const blanked = frames.map((f, i) => (i === descent.length ? { ...f, centerLuma: 216 } : f))
      expect(verifyLandingSwap(blanked, presenters, card, rest).ok).toBe(false)
    })

    it('skips frames recorded before the presenter log starts', () => {
      const { frames, presenters } = landing(clean, descent.length, 3)
      const early: HandoffFrame[] = [
        { index: -2, pageFrame: null, centerLuma: 220, shadowStripLuma: 241 },
        { index: -1, pageFrame: 2, centerLuma: 220, shadowStripLuma: 241 },
      ]
      expect(verifyLandingSwap([...early, ...frames], presenters, card, rest).ok).toBe(true)
    })

    it('skips an unreadable image before the last canvas image and fails one after it', () => {
      const base = landing(clean, descent.length)
      const unreadableAt = (at: number) => base.frames.map((f, i) => (i === at ? { ...f, pageFrame: null } : f))
      expect(verifyLandingSwap(unreadableAt(2), base.presenters, card, rest).ok).toBe(true)
      expect(verifyLandingSwap(unreadableAt(descent.length + 1), base.presenters, card, rest).ok).toBe(false)
    })

    it('fails when the recording skips the last canvas frame, the first page frame, or a later one', () => {
      const base = landing(clean, descent.length)
      expect(verifyLandingSwap(base.frames, base.presenters, card, rest).ok).toBe(true)
      const lastCanvas = descent.length - 1
      for (const skipped of [lastCanvas, descent.length, descent.length + 1]) {
        const verdict = verifyLandingSwap(base.frames.filter((_, i) => i !== skipped), base.presenters, card, rest)
        expect(verdict.ok).toBe(false)
        expect(verdict.reason).toContain('skipped')
      }
    })

    it('ignores a skipped frame before the last canvas image', () => {
      const base = landing(clean, descent.length)
      expect(verifyLandingSwap(base.frames.filter((_, i) => i !== 2), base.presenters, card, rest).ok).toBe(true)
    })

    it('fails closed on an unreadable clock, an unmapped frame, a missing side, or a return to the canvas', () => {
      const base = landing(clean, descent.length)
      const unreadable = base.frames.map((f, i) => (i === descent.length ? { ...f, pageFrame: null } : f))
      expect(verifyLandingSwap(unreadable, base.presenters, card, rest).ok).toBe(false)

      const unmapped = new Map(base.presenters)
      unmapped.delete(descent.length + 1)
      expect(verifyLandingSwap(base.frames, unmapped, card, rest).ok).toBe(false)

      const allCanvas = landing(clean, clean.length)
      expect(verifyLandingSwap(allCanvas.frames, allCanvas.presenters, card, rest).ok).toBe(false)

      const allPage = landing(clean.map(() => rest), 0)
      expect(verifyLandingSwap(allPage.frames, allPage.presenters, card, rest).ok).toBe(false)

      const returned = new Map(base.presenters)
      returned.set(clean.length, 'canvas')
      expect(verifyLandingSwap(base.frames, returned, card, rest).ok).toBe(false)

      expect(verifyLandingSwap(base.frames, new Map(), card, rest).ok).toBe(false)
    })
  })
})
