// useHomeStageFrame — homeStageLaw's frame for a stage panel, kept up to date.
//
// Ownership: the overview and the /why walkthrough both show a demo in such a
// panel, and both take its size from here.

import { useLayoutEffect, useState, type RefObject } from 'react'
import { PHONE } from '../../lib/phoneWindow'
import { useMediaQuery } from '../../lib/useMediaQuery'
import { homeStageFrame, NARROW_STAGE, type StageFrame } from './homeStageLaw'

export interface MeasuredStageFrame extends StageFrame {
  /** The panel's width, 0 before the first measurement. */
  readonly width: number
  /** Whether the demo's caption is the one for a phone. An upright tablet's stage can be narrow enough for a demo's phone layout. */
  readonly captionForPhone: boolean
}

/** The window's height with Safari's bar open. `innerHeight` grows from 714 to
 *  754 px as a scroll folds the bar (iPhone 17, iOS 26.2, 2026-12-27), so a stage
 *  sized from it would grow and push the page under the finger. */
// oxlint-disable-next-line lab-scenes/no-window-size -- the stage is capped to the window's height, which is the page's, not a canvas's
const unfoldedWindowHeight = () => document.documentElement.clientHeight

export function useHomeStageFrame(panelRef: RefObject<HTMLElement | null>): MeasuredStageFrame {
  const [width, setWidth] = useState(0)
  const [windowHeight, setWindowHeight] = useState(unfoldedWindowHeight)
  const isPhone = useMediaQuery(PHONE)
  const isTouchScreen = useMediaQuery('(pointer: coarse)')

  useLayoutEffect(() => {
    const measure = () => setWindowHeight(unfoldedWindowHeight())
    window.addEventListener('resize', measure)
    return () => window.removeEventListener('resize', measure)
  }, [])

  useLayoutEffect(() => {
    const panel = panelRef.current
    if (!panel) return
    const observer = new ResizeObserver(() => setWidth(panel.clientWidth))
    observer.observe(panel)
    setWidth(panel.clientWidth)
    return () => observer.disconnect()
  }, [panelRef])

  const isNarrowTouchStage = isTouchScreen && width > 0 && width < NARROW_STAGE
  return { width, captionForPhone: isPhone || isNarrowTouchStage, ...homeStageFrame(width, windowHeight) }
}
