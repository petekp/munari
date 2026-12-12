// Hero stage — the chosen demo, running live in its own frame.
// Demos are laid out for a desktop window, so the frame renders at a fixed
// width and is scaled down to the stage: a desktop width on wide screens, a
// narrower one on phones so the text stays legible. The stage is never taller
// than the window, so the whole demo fits on screen; a capped frame lays the
// demo out at the shorter height instead of cropping it. The default `auto`
// capture policy keeps HTML-in-canvas where the browser has it and captures
// through snapDOM everywhere else; explicit `?capture=` overrides flow through
// to the stage frame so the caption status matches it.
import { useLayoutEffect, useRef, useState, type Ref } from 'react'
import { CaptureEngineStatus } from '../../components/CaptureEngineStatus'
import { useFramePageReady } from '../../components/siteOpening'
import type { Demo } from '../../components/sceneCatalog'
import { sceneUrl } from '../../captureMode'

// The narrowest width each demo keeps its desktop composition at, and the
// narrower width a phone-sized stage scales down from.
const DESKTOP_WIDTH = 1100
const PHONE_WIDTH = 720
const NARROW_STAGE = 560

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

  const narrow = width < NARROW_STAGE
  const frameWidth = Math.max(width, narrow ? PHONE_WIDTH : DESKTOP_WIDTH)
  const scale = frameWidth ? width / frameWidth : 1
  const stageHeight = Math.round(Math.min(width * (narrow ? 1 : 0.6), windowHeight))
  const frameHeight = Math.round(stageHeight / scale)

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
            style={{ width: frameWidth, height: frameHeight, transform: `scale(${scale})` }}
          />
        )}
      </div>
      <figcaption className="home-stage-caption">
        <p><b>{demo.title}.</b> {demo.instruction}</p>
        <span className="home-stage-meta">
          <CaptureEngineStatus />
          <a href={sceneUrl(demo.id)}>Open full page</a>
        </span>
      </figcaption>
    </figure>
  )
}
