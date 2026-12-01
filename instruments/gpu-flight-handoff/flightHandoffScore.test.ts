import { describe, expect, it } from 'vitest'
import { verifyCrumpleShadow, verifyHandoffSequence, verifyLandingSwap, type LandingFrame, type Presenter } from './flightHandoffScore'

describe('flightHandoffScore', () => {
  it('passes continuous card and shadow handoff and detects deliberate 1-frame faults', () => {
    const clean = [
      { index: 0, centerLuma: 242, shadowStripLuma: 210 },
      { index: 1, centerLuma: 241.5, shadowStripLuma: 209.5 },
      { index: 2, centerLuma: 242, shadowStripLuma: 210.2 },
    ]
    expect(verifyHandoffSequence(clean, 242, 210).ok).toBe(true)

    const blankFrame = [
      { index: 0, centerLuma: 242, shadowStripLuma: 210 },
      { index: 1, centerLuma: 216, shadowStripLuma: 210 },
      { index: 2, centerLuma: 242, shadowStripLuma: 210 },
    ]
    expect(verifyHandoffSequence(blankFrame, 242, 210).ok).toBe(false)

    const shadowDropout = [
      { index: 0, centerLuma: 242, shadowStripLuma: 210 },
      { index: 1, centerLuma: 242, shadowStripLuma: 218 },
      { index: 2, centerLuma: 242, shadowStripLuma: 210 },
    ]
    expect(verifyHandoffSequence(shadowDropout, 242, 210).ok).toBe(false)

    const shadowSpike = [
      { index: 0, centerLuma: 242, shadowStripLuma: 210 },
      { index: 1, centerLuma: 242, shadowStripLuma: 196 },
      { index: 2, centerLuma: 242, shadowStripLuma: 210 },
    ]
    expect(verifyHandoffSequence(shadowSpike, 242, 210).ok).toBe(false)
  })

  it('passes compact wad crumple shadow and rejects stale or missing crumple shadows', () => {
    expect(verifyCrumpleShadow(215.8, 201, 216).ok).toBe(true)
    expect(verifyCrumpleShadow(195, 201, 216).ok).toBe(false)
    expect(verifyCrumpleShadow(216, 214, 216).ok).toBe(false)
  })

  describe('verifyLandingSwap', () => {
    const rest = 183.9
    const card = 239.4
    const descent = [-11, -9, -6.4, -4.8, -3.7, -2.8]
    const landing = (strips: readonly number[], swapAt: number, firstPageFrame = 1) => {
      const frames: LandingFrame[] = strips.map((strip, i) => ({ index: i, pageFrame: firstPageFrame + i, centerLuma: card, shadowStripLuma: strip }))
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
      const early: LandingFrame[] = [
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
