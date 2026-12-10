// Canvas move fixture — a /gpu Surface on its default pointer route, in a
// canvas that stands in page flow below a spacer. `?tall` makes the canvas
// taller than the viewport, so its scroll window is active and a scroll moves
// it with the page.
//
// `canvasMoveCheck.mjs` serves this page in `gate:gpu`, moves the canvas or
// the slot without a draw, and clicks where the button is drawn.

import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Surface, SurfaceCanvas } from '@petepetrash/munari/gpu'

const W = 320
const H = 200
const tall = new URLSearchParams(location.search).has('tall')
const clicks: boolean[] = []
const proof = {
  ready: false,
  presentation: 'page',
  clicks,
  lift: () => {},
  remove: () => {},
  riding() {
    const parked = document.getElementById('btn')?.closest('canvas')
    return parked instanceof HTMLCanvasElement && parked.style.transform.startsWith('matrix3d')
  },
}
Object.assign(window, { canvasMoveProof: proof })

function App() {
  const [inScene, setInScene] = useState(false)
  const [mounted, setMounted] = useState(true)
  proof.lift = () => setInScene(true)
  proof.remove = () => setMounted(false)
  useEffect(() => { proof.ready = true }, [])
  return (
    <>
      <div id="spacer" style={{ height: 0 }} />
      <div style={{ margin: '40px 0 0 60px', width: 480, height: tall ? 3000 : 320, position: 'relative' }}>
        <SurfaceCanvas lighting="none" softwareRendering="allow" style={{ position: 'absolute', inset: 0 }}>
          <div id="slot" style={{ position: 'absolute', left: 80, top: 60 }}>
            {mounted && <Surface size={[W, H]} inScene={inScene} onPresentationChange={(p) => { proof.presentation = p }}>
              <div style={{ width: W, height: H, boxSizing: 'border-box', padding: 20, background: '#e8e8f0', display: 'grid', alignContent: 'center' }}>
                <button id="btn" type="button" style={{ height: 56, fontSize: 17 }} onClick={(e) => { clicks.push(e.nativeEvent.isTrusted) }}>target</button>
              </div>
            </Surface>}
          </div>
        </SurfaceCanvas>
      </div>
    </>
  )
}

const mount = document.getElementById('root')
if (!mount) throw new Error('Missing canvas-move root')
createRoot(mount).render(<App />)
