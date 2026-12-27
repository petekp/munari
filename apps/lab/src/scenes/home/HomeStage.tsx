// Hero stage — the chosen demo, running live in its own frame.
// homeStageLaw.ts sizes the stage and the frame: a demo laid out for a desktop
// window is scaled down to the stage, and one with its own phone layout fills
// a narrow stage at its width. The stage is never taller than the window, so
// the whole demo fits on screen; a capped frame lays the demo out at the
// shorter height instead of cropping it. The default `auto`
// capture policy keeps HTML-in-canvas where the browser has it and captures
// through snapDOM everywhere else; explicit `?capture=` overrides flow through
// to the stage frame so the caption status matches it.
import { useLayoutEffect, useRef, useState, type Ref } from 'react'
import { CaptureEngineStatus } from '../../components/CaptureEngineStatus'
import { useFramePageReady } from '../../components/siteOpening'
import type { Demo } from '../../components/sceneCatalog'
import { sceneUrl } from '../../captureMode'
import { homeStageFrame } from './homeStageLaw'

export function HomeStage({ demo, ref }: { demo: Demo; ref?: Ref<HTMLElement> }) {
  const panelRef = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  // oxlint-disable-next-line lab-scenes/no-window-size -- the stage is capped to the window's height, which is the page's, not a canvas's
  const [windowHeight, setWindowHeight] = useState(() => window.innerHeight)
  const [loaded, setLoaded] = useState('')
  const frame = useRef<HTMLIFrameElement>(null)
  useFramePageReady(frame, () => setLoaded(demo.id))

  useLayoutEffect(() => {
    // oxlint-disable-next-line lab-scenes/no-window-size -- the stage is capped to the window's height, which is the page's, not a canvas's
    const measure = () => setWindowHeight(window.innerHeight)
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

  const { frameWidth, frameHeight, scale, stageHeight } = homeStageFrame(width, windowHeight, demo.phoneLayout === true)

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
        <p><b>{demo.title}.</b> {demo.instruction}</p>
        <span className="home-stage-meta">
          <CaptureEngineStatus />
          <a className="m-touch-target" href={sceneUrl(demo.id)}>Open full page</a>
        </span>
      </figcaption>
    </figure>
  )
}
