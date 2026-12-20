// Logo text fit — the Text size slider ends at the largest size whose
// wordmark fits the window, so every position of the slider changes the word.
//
// The slider ran 0.5 to 2 everywhere. On a 390 px phone the word's base is
// 64 px (logo.css clamps 9vw up to it), so at 2x the word measured 540 px,
// from -75 to 465, and lost its first and last letters (2026-12-19, measured
// in headless Chrome at 390 x 844 for the launch accessibility pass). There
// the slider now ends at 1.3.
//
// The chosen size is kept: the word draws at the smaller of it and the
// slider's end, so a window that narrows and widens again gives the size back.

import { useLayoutEffect, useState, type RefObject } from 'react'

export const TEXT_SCALE_MIN = 0.5
export const TEXT_SCALE_MAX = 2
export const TEXT_SCALE_STEP = 0.05
// Clear space each side of the word at the slider's end. The glyphs overflow
// their slots a little (logo.css), so the word needs room past its grid.
const SIDE_CLEARANCE_PX = 16

// The largest slider step at which a word `wordWidthAtOne` px wide at 1x fits
// a window `windowWidth` px wide, between TEXT_SCALE_MIN and TEXT_SCALE_MAX.
export function largestFittingTextScale(windowWidth: number, wordWidthAtOne: number): number {
  const fit = (windowWidth - 2 * SIDE_CLEARANCE_PX) / wordWidthAtOne
  const steps = Math.floor(fit / TEXT_SCALE_STEP + 1e-9)
  return Math.min(TEXT_SCALE_MAX, Math.max(TEXT_SCALE_MIN, Number((steps * TEXT_SCALE_STEP).toFixed(2))))
}

// The slider's end for the word in `wordRef`, `widthEm` wide, with
// `chosenScale` chosen. The word's computed font-size divided by the scale it
// draws at is the base size logo.css sets, which depends on the window alone.
// The word must fit `.logo-page`, the box that clips it (logo.css).
export function useTextScaleMax(wordRef: RefObject<HTMLElement | null>, widthEm: number, chosenScale: number): number {
  const [max, setMax] = useState(TEXT_SCALE_MAX)
  const shownScale = Math.min(chosenScale, max)
  useLayoutEffect(() => {
    const word = wordRef.current
    const page = word?.closest('.logo-page')
    if (!word || !page) return
    const update = () => {
      const basePx = parseFloat(getComputedStyle(word).fontSize) / shownScale
      setMax(largestFittingTextScale(page.clientWidth, widthEm * basePx))
    }
    update()
    const observer = new ResizeObserver(update)
    observer.observe(page)
    return () => observer.disconnect()
  }, [wordRef, widthEm, shownScale])
  return max
}
