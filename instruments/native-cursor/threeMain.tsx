// The three.js page of the native-cursor probe — one Surface.Mesh on its
// default pointer route, holding a pointer-cursor button and a text input, flat
// or tilted. run.mjs lifts it and reads which cursor Chrome applies over the
// lifted content. The probe needs the default to lift the content, so this
// page sets no pointerRoute (decisions.md #39).
//
// `?covered` puts the slot in a fixed wrapper. That wrapper is a stacking
// context painting below the canvas, which takes pointer events in its default
// scene mode, so the route must relay instead of lifting the content there.
// `?content` sets pointerEvents="content" and leaves a gap at the centre of
// the content, where nothing takes the pointer; the route must still lift it.
import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Surface, SurfaceCanvas, useSurfaceHandle, useSurfaceStatus } from '@petepetrash/munari'

const W = 320
const H = 200
// About 30° and 12°, the tilted pose gate:native-pointer measures.
const TILT: [number, number, number] = [-0.21, 0.52, 0]

const params = new URLSearchParams(location.search)
const covered = params.has('covered')
const contentHits = params.has('content')

const probe = {
  ready: false,
  clicks: 0,
  presentation: 'page',
  lift: () => {},
  setTilt: (_: boolean) => {},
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
    __nativeCursorThree: typeof probe
  }
}
window.__nativeCursorThree = probe

function App() {
  const surface = useSurfaceHandle('native-cursor')
  const [inScene, setInScene] = useState(false)
  const [tilt, setTilt] = useState(false)
  const status = useSurfaceStatus(surface)
  probe.lift = () => setInScene(true)
  probe.setTilt = setTilt
  probe.presentation = status.isTransitioning ? 'moving' : status.presentation ?? 'page'
  useEffect(() => {
    probe.ready = true
  }, [])
  return (
    <>
      <div style={{ position: covered ? 'fixed' : 'absolute', left: `calc(50% - ${W / 2}px)`, top: `calc(50% - ${H / 2}px)`, width: W, height: H }}>
        <Surface.Root surface={surface} inScene={inScene}>
          <Surface.HTML size={[W, H]}>
            <div style={{ width: W, height: H, boxSizing: 'border-box', padding: 20, background: '#e8e8f0', display: 'grid', alignContent: contentHits ? 'space-between' : 'center', gap: 14 }}>
              <button id="btn" type="button" style={{ height: 56, fontSize: 17, cursor: 'pointer', pointerEvents: 'auto' }} onClick={() => { probe.clicks += 1 }}>target</button>
              <input id="field" placeholder="type here" style={{ height: 36, fontSize: 15, padding: '0 10px', pointerEvents: 'auto' }} />
            </div>
          </Surface.HTML>
        </Surface.Root>
      </div>
      <SurfaceCanvas
        softwareRendering="allow"
        style={{ position: 'fixed', inset: 0 }}
        gl={{ alpha: true }}
        frameloop="always"
        dpr={1}
        camera={{ fov: 42, position: [0, 0, 1000] }}
      >
        <Surface.Mesh surface={surface} pointerEvents={contentHits ? 'content' : 'geometry'} placement={tilt ? 'manual' : 'match-dom'} rotation={tilt ? TILT : [0, 0, 0]} position={[0, 0, 0]} />
      </SurfaceCanvas>
    </>
  )
}

const mount = document.getElementById('root')
if (!mount) throw new Error('Missing native-cursor root')
createRoot(mount).render(<App />)
