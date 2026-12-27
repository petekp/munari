// Root pad fixture — one `@petepetrash/munari` card Surface whose hard shadow
// and inner bar slide together, so probe:gpu-pad-transitions can check the
// root binding's pad and motion hold on the same card as `fixture.tsx`.
//
// The card lays out where `fixture.tsx` lays out its card (`padPage.mjs`
// BOX). `gpuPad.enter` puts it in the scene, and `gpuPad.setChrome('slide')`
// moves its shadow from 8 to 120 px right of the box and widens its red bar
// from 8 to 120 px through one 300 ms linear transition. `live=1` sets the
// part's `live`, so it follows every paint. `engine=snapdom` captures through
// snapDOM.

import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { useLayoutEffect, useState } from 'react'
import { useThree } from '@react-three/fiber'
import { Surface, SurfaceCanvas } from '@petepetrash/munari'
import { enableSnapdomCapture } from '@petepetrash/munari/snapdom'
import '@petepetrash/munari/style.css'

const query = new URLSearchParams(location.search)
if (query.get('engine') === 'snapdom') enableSnapdomCapture({ always: true })
const CANVAS_ID = 'gpu-pad-root'
const live = query.get('live') === '1'

const css = `
  body { margin: 0; background: #f4f4f4; }
  .gp-card { position: relative; width: 300px; height: 200px; padding: 16px; box-sizing: border-box; border-radius: 16px; background: #fff; color: #111; font: 15px sans-serif; box-shadow: 8px 0 0 0 #111; transition: box-shadow 300ms linear; }
  .gp-bar { position: absolute; left: 16px; bottom: 16px; width: 8px; height: 8px; background: #dc2626; transition: width 300ms linear; }
  #card[data-chrome~="slide"] { box-shadow: 120px 0 0 0 #111; }
  #card[data-chrome~="slide"] .gp-bar { width: 120px; }
`

let setInScene: (inScene: boolean) => void = () => {}
interface Proof {
  shownAt: number | null
  renderer: unknown
  lift: number
  invalidate: () => void
  enter: () => void
  redraw: () => void
  setChrome: (chrome: 'slide' | null) => void
}
const proof: Proof = {
  shownAt: null,
  renderer: null,
  lift: 0,
  invalidate: () => {},
  enter: () => flushSync(() => setInScene(true)),
  redraw: () => proof.invalidate(),
  setChrome(chrome) {
    const card = document.getElementById('card')
    if (!card) throw new Error('The root pad fixture has no #card')
    if (chrome) card.dataset.chrome = chrome
    else delete card.dataset.chrome
  },
}
Object.assign(window, { gpuPad: proof })

function Renderer() {
  const gl = useThree((state) => state.gl)
  const invalidate = useThree((state) => state.invalidate)
  useLayoutEffect(() => {
    proof.renderer = gl
    proof.invalidate = invalidate
  }, [gl, invalidate])
  return null
}

function RootPadFixture() {
  const [inScene, set] = useState(false)
  setInScene = set
  return (
    <>
      <style>{css}</style>
      <div style={{ padding: 120, width: 300 }}>
        <Surface.Root canvasId={CANVAS_ID} inScene={inScene}
          onPresentationChange={(presented) => { if (presented === 'scene' && proof.shownAt === null) proof.shownAt = performance.now() }}>
          <Surface.HTML live={live}>
            <div className="gp-card" id="card">
              <b>Card</b>
              <p>One letter a month, and nothing else.</p>
              <i className="gp-bar" />
            </div>
          </Surface.HTML>
          <Surface.Mesh />
        </Surface.Root>
      </div>
      <SurfaceCanvas id={CANVAS_ID} camera={{ fov: 75 }} softwareRendering="allow" style={{ position: 'fixed', inset: 0 }}>
        <Renderer />
      </SurfaceCanvas>
    </>
  )
}

const container = document.getElementById('root')
if (!container) throw new Error('The root pad fixture needs a #root element')
createRoot(container).render(<RootPadFixture />)
