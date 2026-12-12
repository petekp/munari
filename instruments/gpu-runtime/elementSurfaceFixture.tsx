// ElementSurface fixture — a /gpu ElementSurface drawing a copy of a small
// form in place, with an opaque cover between the form and the canvas so a
// check sees the canvas's copy alone, at offsets and in a scroller the URL sets.
//
// The form carries `will-change: transform`, as docs/authoring.md asks of an
// ElementSurface's element: without the layer, Chrome on Linux paints its text
// with LCD antialiasing, which no canvas copy can match (platform.md #41).
//
// `elementSurfaceCheck.mjs` serves this page in `gate:gpu` and scores it;
// `instruments/element-surface-cost` measures its first frame and its frame cost.

import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { ElementSurface, getGpuHostStats, SurfaceCanvas, type SurfaceFrameContext, type SurfaceStatus } from '@petepetrash/munari/gpu'
import { enableSnapdomCapture } from '@petepetrash/munari/snapdom'
import { FidelityForm, fidelityCss } from './captureFidelityForm'

const id = 'element-surface'
const params = new URLSearchParams(location.search)
if (params.get('engine') === 'snapdom') enableSnapdomCapture({ always: true })
const offsetTop = Number(params.get('top') ?? '0')
// The form inside a scroll container the canvas does not scroll with.
const ownScroller = params.get('scroller') === 'own'
// Page height past the viewport, so the shared scroller can move the form.
const pageHeight = Number(params.get('pageHeight') ?? '0')
// A deliberate fault: the copy drawn one CSS pixel right of the form.
const shifted = params.get('fault') === 'shift'

const statuses: SurfaceStatus[] = []
const presentations: (string | null)[] = []
const proof = {
  ready: false,
  statuses,
  presentations,
  attachedAt: 0,
  firstSceneAt: 0,
  attach() {},
  detach() {},
  cover(_on: boolean) {},
  scroller: () => document.getElementById('scroller'),
  stats: () => getGpuHostStats(id),
  settled: () => getGpuHostStats(id).workClaims === 0,
}
Object.assign(window, { elementSurfaceProof: proof })

const shiftRight = (ctx: SurfaceFrameContext) => ctx.setPose({ ...ctx.pose, x: ctx.pose.x + 1 })

function ElementSurfaceFixture() {
  const [attached, attach] = useState(params.get('attach') !== 'later')
  const [covered, cover] = useState(false)
  const [form, setForm] = useState<HTMLElement | null>(null)
  proof.attach = () => {
    if (attached) return
    proof.attachedAt = performance.now()
    proof.firstSceneAt = 0
    attach(true)
  }
  proof.detach = () => attach(false)
  proof.cover = cover
  useEffect(() => { setForm(document.getElementById('form')) }, [])
  const content = <FidelityForm />
  return (
    <div id="scroller" style={{ position: 'fixed', inset: 0, overflowY: 'auto' }}>
      <style>{`${fidelityCss} #form { will-change: transform; }`}</style>
      <SurfaceCanvas id={id} frameloop="demand" pointerMode="surfaces" softwareRendering="allow"
        style={{ minHeight: '100%', height: pageHeight || undefined }} onReady={() => { proof.ready = true }}>
        <div id="column" style={{ paddingTop: 40 + offsetTop, paddingLeft: 40 }}>
          {ownScroller ? <div style={{ overflowY: 'auto', height: 300 }}>{content}</div> : content}
        </div>
        {covered && <div style={{ position: 'absolute', inset: 0, zIndex: 5, background: '#fff' }} />}
      </SurfaceCanvas>
      {attached && (
        <ElementSurface canvasId={id} element={form} inScene onFrame={shifted ? shiftRight : undefined}
          onStatusChange={(status) => proof.statuses.push(status)}
          onPresentationChange={(presentation) => {
            proof.presentations.push(presentation)
            if (presentation === 'scene' && !proof.firstSceneAt) proof.firstSceneAt = performance.now()
          }} />
      )}
    </div>
  )
}

const container = document.getElementById('root')
if (!container) throw new Error('The ElementSurface fixture needs a #root element')
createRoot(container).render(<ElementSurfaceFixture />)
