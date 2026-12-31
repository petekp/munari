// GPU pad fixture — one `@petepetrash/munari/gpu` card Surface on the default
// material, with or without outer ink, that enters the scene and bends when
// the probe asks.
//
// `run.mjs` serves this page and drives it through `window.gpuPad`. With
// `ink=1` the card paints an outline and an outer shadow outside its border
// box, so its capture is padded and the plane draws the pad; with
// `ink=outline` it paints the outline and a transparent shadow, so its store
// and plane are the ink card's, with `ink=outline-only` it paints the outline
// and no shadow, and with `ink=0` it paints neither.
// `ink=ring` paints an opaque 6 px ring as its shadow and an outline at
// offset 0 over the ring's inner edge, on a half-transparent background;
// `ink=ring-outline` paints the same outline over a transparent ring. The card always lists `pageShadow()`; `fade=1` sets its `fadeCssShadow`
// (decisions.md #103). `gpuPad.bend` lifts the plane's middle by that many CSS
// px through `deform`, and `gpuPad.lift` raises the whole card by that many
// CSS px through `setPose`. `gpuPad.shadowCapture()` reads the paints and
// store size of the capture that holds the CSS shadow apart.
// `material=custom` or `gpuPad.setMaterial('custom')` draws the card with a
// custom material (registry/materials/vignette), `material=finish` draws it
// with a finish, and `gpuPad.setChrome` restyles the card as
// a hover would (a larger shadow) or a focus would (another outline colour).
// With `hover=clear` the hover's shadow has the same geometry, fully
// transparent, so the hover grows the pad and draws nothing in it.
// With `slide=1` the card casts a hard shadow 8 px to its right and holds a
// red bar 8 px wide; `gpuPad.setChrome('slide')` moves the shadow to 120 px
// and widens the bar to 120 px through the same 300 ms linear transition, so
// in every unclipped picture the shadow reaches as far past the box as the
// bar is wide. `slide=overshoot` eases both with cubic-bezier(0.3, 1.8, 0.6,
// 1), which carries them to 139.8 px before they settle at 120 px.
// `slide=custom` draws both from `--room`, a registered custom property that
// the page body transitions from 8 to 120 px, outside the Surface.
// `gpuPad.afterNextCardPaint` makes a change in the first frame after the
// card's next paint, once the engine has ticked for that paint.
// `refresh=live` sets `refresh="live"`, so the card follows every paint.
// `engine=snapdom` captures through snapDOM. `stepper=N` runs the canvas on
// `frameloop="manual"` and steps it N times in each page frame with
// `stepGpuFrame`, so canvas frames outnumber page frames (decisions.md #60).

import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import { useState } from 'react'
import { Surface, SurfaceCanvas, pageShadow, paintStats, requestGpuFrame, stepGpuFrame, type GpuRenderer, type SurfaceFinish, type SurfaceFrameContext } from '@petepetrash/munari/gpu'
import { enableSnapdomCapture } from '@petepetrash/munari/snapdom'
import { vignetteManifest } from '../../registry/materials/vignette.material.gen'

const query = new URLSearchParams(location.search)
if (query.get('engine') === 'snapdom') enableSnapdomCapture({ always: true })
const INK_CLASSES = new Map([['0', 'gp-card'], ['outline', 'gp-card gp-clear-shadow gp-outline'], ['outline-only', 'gp-card gp-outline'], ['ring', 'gp-card gp-ring gp-outline-tight'], ['ring-outline', 'gp-card gp-clear-ring gp-outline-tight']])
const SLIDE_CLASSES = new Map([['1', 'gp-card gp-slide'], ['overshoot', 'gp-card gp-slide gp-overshoot'], ['custom', 'gp-card gp-room']])
const slideClass = SLIDE_CLASSES.get(query.get('slide') ?? '')
const slides = slideClass !== undefined
const inkClass = slideClass ?? INK_CLASSES.get(query.get('ink') ?? '1') ?? 'gp-card gp-shadow gp-outline'
const cardClass = query.get('hover') === 'clear' ? `${inkClass} gp-hover-clear` : inkClass
const effects = [pageShadow({ fadeCssShadow: query.get('fade') === '1' })]
const CANVAS_ID = 'gpu-pad'
const refresh = query.get('refresh') === 'live' ? 'live' : 'auto'
const stepsPerPageFrame = Number(query.get('stepper') ?? 0)
if (stepsPerPageFrame > 0) {
  const step = () => {
    for (let i = 0; i < stepsPerPageFrame; i++) stepGpuFrame(CANVAS_ID, 1000 / 60 / stepsPerPageFrame)
    requestAnimationFrame(step)
  }
  requestAnimationFrame(step)
}

const css = `
  body { margin: 0; background: #f4f4f4; }
  .gp-card { width: 300px; height: 200px; padding: 16px; box-sizing: border-box; border-radius: 16px; background: #fff; color: #111; font: 15px sans-serif; }
  .gp-shadow { box-shadow: 0 12px 24px rgba(0, 0, 0, 0.3); }
  .gp-clear-shadow { box-shadow: 0 12px 24px rgba(0, 0, 0, 0); }
  .gp-outline { outline: 2px solid #2563eb; outline-offset: 3px; }
  .gp-ring { box-shadow: 0 0 0 6px #111; background: rgba(255, 255, 255, 0.5); }
  .gp-clear-ring { box-shadow: 0 0 0 6px rgba(17, 17, 17, 0); background: rgba(255, 255, 255, 0.5); }
  .gp-outline-tight { outline: 2px solid #2563eb; outline-offset: 0; }
  #card[data-chrome~="hover"] { box-shadow: 0 16px 32px rgba(0, 0, 0, 0.35); }
  #card.gp-hover-clear[data-chrome~="hover"] { box-shadow: 0 16px 32px rgba(0, 0, 0, 0); }
  #card[data-chrome~="focus"] { outline-color: #dc2626; }
  .gp-slide { position: relative; box-shadow: 8px 0 0 0 #111; transition: box-shadow 300ms linear; }
  .gp-bar { position: absolute; left: 16px; bottom: 16px; width: 8px; height: 8px; background: #dc2626; transition: width 300ms linear; }
  #card[data-chrome~="slide"] { box-shadow: 120px 0 0 0 #111; }
  #card[data-chrome~="slide"] .gp-bar { width: 120px; }
  .gp-overshoot, .gp-overshoot .gp-bar { transition-timing-function: cubic-bezier(0.3, 1.8, 0.6, 1); }
  @property --room { syntax: '<length>'; inherits: true; initial-value: 8px; }
  body { --room: 8px; transition: --room 300ms linear; }
  body:has(#card.gp-room[data-chrome~="slide"]) { --room: 120px; }
  #card.gp-room { position: relative; box-shadow: var(--room) 0 0 0 #111; }
  #card.gp-room .gp-bar { width: var(--room); transition: none; }
`

let setInScene: (inScene: boolean) => void = () => {}
type MaterialKind = 'default' | 'custom' | 'finish'
let setMaterialKind: (kind: MaterialKind) => void = () => {}
const FINISH: SurfaceFinish = { roughness: 0.5, metalness: 0 }
interface Proof {
  enteredAt: number | null
  shownAt: number | null
  renderer: GpuRenderer | null
  bend: number
  lift: number
  deformed: boolean
  enter: () => void
  redraw: () => void
  shadowCapture: () => { paints: number; store: [number, number] } | null
  afterNextCardPaint: (change: () => void) => void
  setMaterial: (kind: MaterialKind) => void
  setChrome: (chrome: 'hover' | 'focus' | 'hover focus' | 'slide' | null) => void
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
  shadowCapture() {
    const stats = paintStats().find((entry) => entry.label === 'shadow-apart')
    const twin = [...document.querySelectorAll('canvas div')].find((el) => el instanceof HTMLElement && el.style.boxShadow.startsWith('rgb'))
    const canvas = twin?.closest('canvas')
    return stats && canvas ? { paints: stats.paints, store: [canvas.width, canvas.height] } : null
  },
  afterNextCardPaint(change) {
    const paints = () => paintStats().find((entry) => !entry.label.startsWith('shadow-apart'))?.paints ?? 0
    const from = paints()
    const poll = () => {
      if (paints() > from) requestAnimationFrame(change)
      else setTimeout(poll, 0)
    }
    setTimeout(poll, 0)
  },
  setMaterial: (kind) => flushSync(() => setMaterialKind(kind)),
  setChrome(chrome) {
    const card = document.getElementById('card')
    if (!card) throw new Error('The GPU pad fixture has no #card')
    if (chrome) card.dataset.chrome = chrome
    else delete card.dataset.chrome
  },
}
Object.assign(window, { gpuPad: proof })

function onFrame(ctx: SurfaceFrameContext) {
  const [w, h] = ctx.size
  ctx.deform((x, y) => ({ x, y, z: proof.bend * Math.cos((Math.PI * (x - w / 2)) / w) * Math.cos((Math.PI * (y - h / 2)) / h) }))
  if (proof.lift !== 0) ctx.setPose({ ...ctx.basePose, z: proof.lift })
  proof.deformed = ctx.geometry.deformed
}

function GpuPadFixture() {
  const [inScene, set] = useState(false)
  const queried = query.get('material')
  const [materialKind, setKind] = useState<MaterialKind>(queried === 'custom' || queried === 'finish' ? queried : 'default')
  setInScene = set
  setMaterialKind = setKind
  return (
    <SurfaceCanvas id={CANVAS_ID} softwareRendering="allow" frameloop={stepsPerPageFrame > 0 ? 'manual' : 'demand'} onReady={(renderer) => { proof.renderer = renderer }} style={{ minHeight: '100vh' }}>
      <style>{css}</style>
      <div style={{ padding: 120, width: 300 }}>
        <Surface canvasId={CANVAS_ID} inScene={inScene} refresh={refresh} segments={[16, 12]} effects={effects} onFrame={onFrame}
          material={materialKind === 'custom' ? vignetteManifest : undefined} finish={materialKind === 'finish' ? FINISH : undefined}
          onPresentationChange={(presented) => { if (presented === 'scene' && proof.shownAt === null) proof.shownAt = performance.now() }}>
          <div className={cardClass} id="card">
            <b>Card</b>
            <p>One letter a month, and nothing else.</p>
            {slides && <i className="gp-bar" />}
          </div>
        </Surface>
      </div>
    </SurfaceCanvas>
  )
}

const container = document.getElementById('root')
if (!container) throw new Error('The GPU pad fixture needs a #root element')
createRoot(container).render(<GpuPadFixture />)
