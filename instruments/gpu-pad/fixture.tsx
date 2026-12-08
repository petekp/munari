// GPU pad fixture — one `@petepetrash/munari/gpu` card Surface on the default
// material, with or without outer ink, that enters the scene and bends when
// the probe asks.
//
// `run.mjs` serves this page and drives it through `window.gpuPad`. With
// `ink=1` the card paints an outline and an outer shadow outside its border
// box, so its capture is padded and the flat plane draws the pad; with
// `ink=0` it paints neither. `shadow=1` passes the `shadow` prop, which
// draws the CSS shadow layers only while the plane draws the box alone
// (decisions.md #97). `gpuPad.bend` lifts the plane's middle by that many CSS
// px through `deform`, and `gpuPad.lift` raises the whole card by that many
// CSS px through `setPose`.

import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import { useState } from 'react'
import { Surface, SurfaceCanvas, requestGpuFrame, type GpuRenderer, type SurfaceFrameContext } from '@petepetrash/munari/gpu'

const query = new URLSearchParams(location.search)
const ink = query.get('ink') !== '0'
const shadow = query.get('shadow') !== '0'
const CANVAS_ID = 'gpu-pad'

const css = `
  body { margin: 0; background: #f4f4f4; }
  .gp-card { width: 300px; height: 200px; padding: 16px; box-sizing: border-box; border-radius: 16px; background: #fff; color: #111; font: 15px sans-serif; }
  .gp-ink { box-shadow: 0 12px 24px rgba(0, 0, 0, 0.3); outline: 2px solid #2563eb; outline-offset: 3px; }
`

let setInScene: (inScene: boolean) => void = () => {}
interface Proof {
  enteredAt: number | null
  shownAt: number | null
  renderer: GpuRenderer | null
  bend: number
  lift: number
  deformed: boolean
  enter: () => void
  redraw: () => void
}
const proof: Proof = {
  enteredAt: null,
  shownAt: null,
  renderer: null,
  bend: 0,
  lift: 0,
  deformed: false,
  enter() {
    proof.enteredAt = performance.now()
    flushSync(() => setInScene(true))
  },
  redraw: () => requestGpuFrame(CANVAS_ID),
}
Object.assign(window, { gpuPad: proof })

function onFrame(ctx: SurfaceFrameContext) {
  const [w, h] = ctx.size
  ctx.deform((x, y) => ({ x, y, z: proof.bend * Math.cos((Math.PI * x) / w) * Math.cos((Math.PI * y) / h) }))
  if (proof.lift !== 0) ctx.setPose({ ...ctx.basePose, z: proof.lift })
  proof.deformed = ctx.geometry.deformed
}

function GpuPadFixture() {
  const [inScene, set] = useState(false)
  setInScene = set
  return (
    <SurfaceCanvas id={CANVAS_ID} softwareRendering="allow" onReady={(renderer) => { proof.renderer = renderer }} style={{ minHeight: '100vh' }}>
      <style>{css}</style>
      <div style={{ padding: 120, width: 300 }}>
        <Surface canvasId={CANVAS_ID} inScene={inScene} segments={[16, 12]} shadow={shadow} onFrame={onFrame}
          onPresentationChange={(presented) => { if (presented === 'scene' && proof.shownAt === null) proof.shownAt = performance.now() }}>
          <div className={ink ? 'gp-card gp-ink' : 'gp-card'} id="card">
            <b>Card</b>
            <p>One letter a month, and nothing else.</p>
          </div>
        </Surface>
      </div>
    </SurfaceCanvas>
  )
}

const container = document.getElementById('root')
if (!container) throw new Error('The GPU pad fixture needs a #root element')
createRoot(container).render(<GpuPadFixture />)
