import { readSurfaceFrameState } from '@petepetrash/munari/advanced'
// The page half of the lifting-pointer gate: one retained button records
// clicks and the presentation at event time. Decision #33 keeps input on
// the visible presentation throughout preparation and return. The original
// two-copy binding misrouted 3/3 preparation clicks (2026-08-19); the current
// fixture keeps the click, hover, page visibility and scene-lifetime checks.
//
// The run.mjs side drives real (trusted) clicks; nothing here dispatches
// events. It records the retained button's event-time presentation, public
// status, canvas input blocking, and page visibility.
import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { useFrame } from '@react-three/fiber'
import {
  Surface,
  SurfaceCanvas,
  useSurfaceHandle,
  useSurfaceStatus,
  type SurfaceDestination,
  type SurfaceHandle,
} from '@petepetrash/munari'
import { enableSnapdomCapture } from '@petepetrash/munari/snapdom'
import { detectHtmlInCanvas } from '@munari/core'

const W = 320
const H = 160

// `scroll` stands the Surface in a tall page scrolled by that many px, at
// the same place on screen as the unscrolled case.
const params = new URLSearchParams(window.location.search)
if (params.get('engine') === 'snapdom') enableSnapdomCapture({ always: true })
const scroll = Number(params.get('scroll') ?? '0')

interface ClickRecord {
  presentationAtClick: string
  t: number
  state: { presentation: string | null; isTransitioning: boolean }
  canvasSolid: boolean | null
  pageVisible: boolean | null
}

const clicks: ClickRecord[] = []

type PointerObservation = Pick<ReturnType<typeof useSurfaceStatus>, 'presentation' | 'isTransitioning' | 'sceneReady'>
function initialState(): PointerObservation { return {presentation:null,isTransitioning:false,sceneReady:false} }
const probe = {
  capable: detectHtmlInCanvas().drawElementImage,
  ready: false,
  clicks,
  scene: { active: 0, frames: 0, lastFrameAt: 0 },
  state: initialState(),
  setRenderIn: (_: SurfaceDestination) => {},
  buttonCenter() {
    const el = document.getElementById('btn')
    if (!el) return null
    const r = el.getBoundingClientRect()
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 }
  },
  canvasSolid() {
    const c = [...document.querySelectorAll('canvas')].find(canvas=>!canvas.firstElementChild)
    return c ? getComputedStyle(c).pointerEvents !== 'none' : null
  },
  pageVisible() {
    const el = document.querySelector('.page-slot')
    return el ? getComputedStyle(el).visibility !== 'hidden' : null
  },
  /** Where a part's parked copy stands, or null when it rests outside the viewport. */
  partCenter(part: string) {
    const el = document.querySelector(`[data-munari-instance="source"][data-munari-part="${part}"]`)
    const r = el?.getBoundingClientRect()
    if (!r || r.right <= 0 || r.bottom <= 0 || r.left >= innerWidth || r.top >= innerHeight) return null
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 }
  },
  /** The part, or else the tag, that the last trusted pointerdown reached. */
  lastDown: '',
  hoverState() {
    const button = document.getElementById('btn')
    return {realHover:button?.matches(':hover')??false,dataHover:button?.hasAttribute('data-hover')??false}
  },
}

declare global {
  interface Window {
    __probe: typeof probe
  }
}
window.__probe = probe

function TargetButton({surface}:{surface:SurfaceHandle}) {
  return (
    <div
      style={{
        width: W,
        height: H,
        background: '#e8e8f0',
        display: 'grid',
        placeItems: 'center',
      }}
    >
      <button
        id="btn"
        style={{ width: 220, height: 64, fontSize: 18 }}
        onClick={() => {
          probe.clicks.push({
            presentationAtClick:readSurfaceFrameState(surface).presentation ?? 'waiting',
            t: performance.now(),
            state: { presentation: probe.state.presentation, isTransitioning: probe.state.isTransitioning },
            canvasSolid: probe.canvasSolid(),
            pageVisible: probe.pageVisible(),
          })
        }}
      >
        target
      </button>
    </div>
  )
}

// A custom scene contributes a frame subscription outside its mesh. Its
// cleanup proves that Surface.Scene retains and releases the entire subtree.
function TrackedPresenter() {
  useFrame(() => {
    probe.scene.frames++
    probe.scene.lastFrameAt = performance.now()
  })
  useEffect(() => {
    probe.scene.active++
    return () => {
      probe.scene.active--
    }
  }, [])
  return <Surface.Mesh placement="match-dom" />
}

// How long each lift stays in preparation. The runner clicks into it at
// 100, 350 and 550 ms, and hovers at about 400 ms.
const HOLD_MS = 700

// Mounts with the scene, so every lift waits HOLD_MS for this part's
// presenter while the page's own presenter is registered and drawing.
function HoldPresenter() {
  const [ready, setReady] = useState(false)
  useEffect(() => {
    const timer = setTimeout(() => setReady(true), HOLD_MS)
    return () => clearTimeout(timer)
  }, [])
  return ready ? <Surface.Mesh part="hold" placement="match-dom" pointerEvents="none" /> : null
}

function App() {
  const surface = useSurfaceHandle('lifting-pointer')
  const [view, setRenderIn] = useState<SurfaceDestination>(() =>
    new URLSearchParams(window.location.search).get('initial') === 'scene' ? 'scene' : 'page',
  )
  const st = useSurfaceStatus(surface)
  probe.setRenderIn = setRenderIn
  probe.state = { presentation: st.presentation, isTransitioning: st.isTransitioning, sceneReady: st.sceneReady }
  useEffect(() => {
    window.scrollTo(0, scroll)
    const record = (e: PointerEvent) => {
      if (!(e.target instanceof Element) || !e.isTrusted) return
      probe.lastDown = e.target.closest('[data-munari-part]')?.getAttribute('data-munari-part') ?? e.target.tagName
    }
    document.addEventListener('pointerdown', record, true)
    probe.ready = true
    return () => document.removeEventListener('pointerdown', record, true)
  }, [])

  const content = <TargetButton surface={surface} />
  return (
    <>
      {scroll > 0 && <div style={{ height: 2400 }} />}
      <div style={{ position: scroll > 0 ? 'absolute' : 'fixed', left: 60, top: 60 + scroll, width: W, height: H }}>
        <Surface.Root surface={surface} inScene={view === 'scene'}>
          <Surface.HTML pageClassName="page-slot" size={[W,H]}>{content}</Surface.HTML>
          {/* The lifting window: a declared part with no presenter holds the
              lift (decisions.md #37), and HoldPresenter arrives HOLD_MS in. */}
          <Surface.HTML part="hold" size={[1,1]}><div style={{ width: 1, height: 1 }} /></Surface.HTML>
        </Surface.Root>
      </div>
      <SurfaceCanvas
        pointerMode="surfaces"
        softwareRendering="allow"
        style={{ position: 'fixed', inset: 0 }}
        gl={{ alpha: true }}
        frameloop="demand"
        dpr={1}
        camera={{ fov: 40, position: [0, 0, 10] }}
        onCreated={(s) => s.gl.setClearAlpha(0)}
      >
        <Surface.Scene surface={surface}>
          <TrackedPresenter />
          <HoldPresenter />
        </Surface.Scene>
      </SurfaceCanvas>
    </>
  )
}

createRoot(document.getElementById('root')!).render(<App />)
