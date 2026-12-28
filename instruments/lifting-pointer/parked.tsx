// Hidden copy page — Surfaces drawn in the scene from an overlay, whose HTML is
// parked at the top left of the viewport, above a page button (decisions.md #39).
//
// `?binding=three|gpu` picks the binding and `&card=` the case. `relay` is a card
// that takes the pointer through the relay. `inert` is a `pointerEvents="none"`
// card whose button sets `pointer-events: auto`. `nested` is a relayed card inside
// a relayed card. The overlay is a stacking context, as a dialog's is, so the
// parked HTML stands above the page. parkedPress.mjs supplies the trusted
// clicks; nothing here dispatches an event.
import { useEffect, useState, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { Surface, SurfaceCanvas, type SurfacePresentation } from '@petepetrash/munari'
import { Surface as GpuSurface, SurfaceCanvas as GpuSurfaceCanvas } from '@petepetrash/munari/gpu'
import '@petepetrash/munari/style.css'

const params = new URLSearchParams(window.location.search)
const onGpu = params.get('binding') === 'gpu'
const card = params.get('card')

const CANVAS = 'cards'
const OVERLAY = { left: 400, top: 300 }

interface ClickRecord {
  id: string
  trusted: boolean
  /** Whether the click landed in the parked HTML. */
  parked: boolean
}

const clicks: ClickRecord[] = []
const presentations: Record<string, string> = {}
const parked = {
  ready: false,
  clicks,
  presentations,
  show: (_: boolean) => {},
}

declare global {
  interface Window {
    __parked: typeof parked
  }
}
window.__parked = parked

document.addEventListener('click', (e) => {
  if (!(e.target instanceof Element)) return
  clicks.push({
    id: e.target.id || e.target.tagName,
    trusted: e.isTrusted,
    parked: e.target.closest('[data-munari-parked]') !== null,
  })
}, true)

interface CardProps {
  name: string
  inScene: boolean
  route?: 'relay' | 'auto'
  pointerEvents?: 'geometry' | 'none'
  children: ReactNode
}

function Card({ name, inScene, route = 'relay', pointerEvents = 'geometry', children }: CardProps) {
  const present = (presentation: SurfacePresentation) => {
    presentations[name] = presentation ?? 'waiting'
  }
  if (onGpu) {
    return (
      <GpuSurface canvasId={CANVAS} inScene={inScene} pointerRoute={route} pointerEvents={pointerEvents} onPresentationChange={present}>
        {children}
      </GpuSurface>
    )
  }
  return (
    <Surface.Root canvasId={CANVAS} inScene={inScene} onPresentationChange={present}>
      <Surface.HTML>{children}</Surface.HTML>
      <Surface.Mesh pointerRoute={route} pointerEvents={pointerEvents} />
    </Surface.Root>
  )
}

const FACE = { background: '#e8e8f0', display: 'grid', placeItems: 'center' } as const

function Cards({ inScene }: { inScene: boolean }) {
  if (card === 'inert') {
    return (
      <Card name="card" inScene={inScene} route="auto" pointerEvents="none">
        <div style={{ ...FACE, width: 200, height: 120 }}>
          <button id="card" style={{ width: 120, height: 60, pointerEvents: 'auto' }}>card</button>
        </div>
      </Card>
    )
  }
  if (card === 'nested') {
    return (
      <Card name="card" inScene={inScene}>
        <div style={{ position: 'relative', width: 240, height: 160, background: '#e8e8f0' }}>
          <button id="card" style={{ position: 'absolute', left: 10, top: 10, width: 100, height: 40 }}>card</button>
          <div id="innerSlot" style={{ position: 'absolute', left: 120, top: 70, width: 100, height: 60 }}>
            <Card name="inner" inScene={inScene}>
              <div style={{ ...FACE, width: 100, height: 60 }}>
                <button id="inner" style={{ width: 80, height: 40 }}>inner</button>
              </div>
            </Card>
          </div>
        </div>
      </Card>
    )
  }
  return (
    <Card name="card" inScene={inScene}>
      <div style={{ ...FACE, width: 200, height: 120 }}>
        <button id="card" style={{ width: 120, height: 60 }}>card</button>
      </div>
    </Card>
  )
}

function App() {
  const [inScene, setInScene] = useState(false)
  useEffect(() => {
    parked.show = setInScene
    parked.ready = true
  }, [])
  const canvasStyle = { position: 'fixed', inset: 0, zIndex: 2 } as const
  return (
    <>
      <button id="page" style={{ position: 'fixed', inset: 0, width: '100%', height: '100%' }}>page</button>
      <div id="cardSlot" style={{ position: 'fixed', ...OVERLAY, zIndex: 1 }}>
        <Cards inScene={inScene} />
      </div>
      {onGpu
        ? <GpuSurfaceCanvas id={CANVAS} pointerMode="surfaces" softwareRendering="allow" style={canvasStyle} />
        : <SurfaceCanvas
            id={CANVAS}
            pointerMode="surfaces"
            softwareRendering="allow"
            frameloop="demand"
            orthographic
            camera={{ position: [0, 0, 20], near: 0.1, far: 100 }}
            gl={{ alpha: true }}
            style={canvasStyle}
            onCreated={(state) => state.gl.setClearAlpha(0)}
          />}
    </>
  )
}

createRoot(document.getElementById('root')!).render(<App />)
