// Hero stage — the chosen demo, running live in its own frame.
// homeStageLaw.ts sizes the stage and the frame: a wide stage scales the demo
// down from a desktop window, and a phone-sized one shows it at its real size.
// The stage is never taller than the window, so the whole demo fits on screen; a
// capped frame lays the demo out at the shorter height instead of cropping it.
// The default `auto` capture policy keeps HTML-in-canvas where the browser has it
// and captures through snapDOM everywhere else; explicit `?capture=` overrides
// flow through to the stage frame so the caption status matches it.
import { useLayoutEffect, useRef, useState, type Ref } from 'react'
import { CaptureEngineStatus } from '../../components/CaptureEngineStatus'
import { useFramePageReady } from '../../components/siteOpening'
import type { Demo } from '../../components/sceneCatalog'
import { sceneUrl } from '../../captureMode'
import { PHONE } from '../../lib/phoneWindow'
import { useMediaQuery } from '../../lib/useMediaQuery'
import { homeStageFrame } from './homeStageLaw'

/** The window's height with Safari's bar open. `innerHeight` grows from 714 to
 *  754 px as a scroll folds the bar (iPhone 17, iOS 26.2, 2026-12-27), so a stage
 *  sized from it would grow and push the page under the finger. */
// oxlint-disable-next-line lab-scenes/no-window-size -- the stage is capped to the window's height, which is the page's, not a canvas's
const unfoldedWindowHeight = () => document.documentElement.clientHeight

export function HomeStage({ demo, ref }: { demo: Demo; ref?: Ref<HTMLElement> }) {
  const isPhone = useMediaQuery(PHONE)
  const panelRef = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  const [windowHeight, setWindowHeight] = useState(unfoldedWindowHeight)
  const [loaded, setLoaded] = useState('')
  const frame = useRef<HTMLIFrameElement>(null)
  useFramePageReady(frame, () => setLoaded(demo.id))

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
  }, [])

  const { frameWidth, frameHeight, scale, stageHeight } = homeStageFrame(width, windowHeight)

  return (
    <figure ref={ref} className="home-stage" aria-label={`${demo.title} demo`}>
      <div ref={panelRef} className="home-stage-panel" style={{ height: stageHeight || undefined }}>
        {width > 0 && (
          <iframe
            ref={frame}
            key={demo.id}
            className="home-stage-frame"
            title={`${demo.title} demo`}
            src={sceneUrl(demo.id, { framed: true, bare: true })}
            data-loaded={loaded === demo.id || undefined}
            // Until the demo reports ready the frame is transparent, and
            // opacity alone leaves its controls in the tab order and the
            // accessibility tree.
            inert={loaded !== demo.id}
            style={{ width: frameWidth, height: frameHeight, transform: `scale(${scale})` }}
          />
        )}
      </div>
      <figcaption className="home-stage-caption">
        <p><b>{demo.title}.</b> {(isPhone && demo.phoneInstruction) || demo.instruction}</p>
        <span className="home-stage-meta">
          <CaptureEngineStatus />
          <a className="m-touch-target" href={sceneUrl(demo.id)}>Open full page</a>
        </span>
      </figcaption>
    </figure>
  )
}
