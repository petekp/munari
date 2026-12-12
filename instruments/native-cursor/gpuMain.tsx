// The /gpu page of the native-cursor probe — one /gpu Surface on its default
// pointer route, holding a pointer-cursor button and a text input. run.mjs
// lifts it and reads which cursor Chrome applies over the lifted content.
// The probe needs the default to lift the content, so this page sets no
// pointerRoute (decisions.md #39).
//
// `?covered` puts the Surface in a stacking context painting below the
// canvas and lets the canvas take pointer events, so the route must relay
// instead of lifting the content there.
import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Surface, SurfaceCanvas, type SurfacePresentation } from '@petepetrash/munari/gpu'

const W = 320
const H = 200

const covered = new URLSearchParams(location.search).has('covered')

// What onPresentationChange last reported: the page until the Surface reports.
let presentation: SurfacePresentation = 'page'

const probe = {
  ready: false,
  clicks: 0,
  get presentation() { return presentation },
  set presentation(next: SurfacePresentation) { presentation = next },
  lift: () => {},
  riding() {
    const canvas = document.getElementById('btn')?.closest('canvas')
    return canvas instanceof HTMLCanvasElement && canvas.style.transform.startsWith('matrix3d') && canvas.style.visibility === 'hidden'
  },
  rectOf(id: string) {
    const r = document.getElementById(id)?.getBoundingClientRect()
    return r ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null
  },
  hoverOf(id: string) {
    const el = document.getElementById(id)
    return el ? { realHover: el.matches(':hover') } : null
  },
}

declare global {
  interface Window {
    __nativeCursorGpu: typeof probe
  }
}
window.__nativeCursorGpu = probe

function App() {
  const [inScene, setInScene] = useState(false)
  probe.lift = () => setInScene(true)
  useEffect(() => {
    probe.ready = true
  }, [])
  return (
    <div style={{ position: 'fixed', left: `calc(50% - ${W / 2}px)`, top: `calc(50% - ${H / 2}px)`, width: W, height: H }}>
      <SurfaceCanvas lighting="none" softwareRendering="allow" pointerMode={covered ? 'scene' : 'surfaces'} style={{ position: 'fixed', inset: 0 }}>
        <div style={{ position: 'relative', zIndex: covered ? 0 : 'auto' }}>
          <Surface size={[W, H]} inScene={inScene} onPresentationChange={(p) => { probe.presentation = p }}>
            <div style={{ width: W, height: H, boxSizing: 'border-box', padding: 20, background: '#e8e8f0', display: 'grid', alignContent: 'center', gap: 14 }}>
              <button id="btn" type="button" style={{ height: 56, fontSize: 17, cursor: 'pointer' }} onClick={() => { probe.clicks += 1 }}>target</button>
              <input id="field" placeholder="type here" style={{ height: 36, fontSize: 15, padding: '0 10px' }} />
            </div>
          </Surface>
        </div>
      </SurfaceCanvas>
    </div>
  )
}

const mount = document.getElementById('root')
if (!mount) throw new Error('Missing native-cursor root')
createRoot(mount).render(<App />)
