// ElementSurface fixture — a /gpu ElementSurface drawing a copy of a small
// form in place, with an opaque cover between the form and the canvas so a
// check sees the canvas's copy alone, at offsets and in a scroller the URL sets.
// The ElementSurface is exclusive, so the form is held hidden while the copy
// stands in for it; the proof logs each hold change with the form's state.
//
// The form carries `will-change: transform`, as docs/authoring.md asks of an
// ElementSurface's element: without the layer, Chrome on Linux paints its text
// with LCD antialiasing, which no canvas copy can match (platform.md #41).
//
// `elementSurfaceCheck.mjs` serves this page in `gate:gpu` and scores it;
// `instruments/element-surface-cost` measures its first frame and its frame cost.

import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { ElementSurface, getGpuHostStats, simulateGpuDeviceLoss, SurfaceCanvas, type SurfaceFrameContext, type SurfaceStatus } from '@petepetrash/munari/gpu'
import { setPageHeld } from '@petepetrash/munari/advanced'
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
// The author's own inline visibility and aria-hidden, which the hold must give back exactly.
const authorState = params.get('author') === '1'
// A form that transitions every property, so neither a hold nor a release may wait out a visibility transition.
const transitioned = params.get('transition') === '1'

interface FormState { readonly style: string; readonly inert: boolean; readonly ariaHidden: string | null }
interface HoldChange { readonly held: boolean; readonly at: number; readonly presentation: string | null | undefined; readonly visibility: string; readonly state: FormState }

const formState = (form: HTMLElement): FormState => ({ style: form.style.cssText, inert: form.inert, ariaHidden: form.getAttribute('aria-hidden') })

const statuses: SurfaceStatus[] = []
const presentations: (string | null)[] = []
const holdChanges: HoldChange[] = []

/** What a `transition: all` element computes in the task that releases its page hold. */
function releasedVisibility(): string {
  const element = document.createElement('div')
  element.style.transition = 'all 1s'
  document.body.append(element)
  if (getComputedStyle(element).visibility !== 'visible') throw new Error('The release probe must start visible')
  const owner = {}
  setPageHeld(element, owner, true)
  setPageHeld(element, owner, false)
  const visibility = getComputedStyle(element).visibility
  element.remove()
  return visibility
}
const proof = {
  ready: false,
  statuses,
  presentations,
  holdChanges,
  formPointerDowns: 0,
  formState: () => { const form = document.getElementById('form'); return form ? formState(form) : null },
  loseDevice: () => simulateGpuDeviceLoss(id),
  releasedVisibility: () => releasedVisibility(),
  land() {},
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
  const [inScene, setInScene] = useState(true)
  const [form, setForm] = useState<HTMLElement | null>(null)
  proof.attach = () => {
    if (attached) return
    proof.attachedAt = performance.now()
    proof.firstSceneAt = 0
    attach(true)
  }
  proof.detach = () => attach(false)
  proof.land = () => setInScene(false)
  proof.cover = cover
  useEffect(() => {
    const element = document.getElementById('form')
    if (!element) throw new Error('The ElementSurface fixture renders no #form')
    if (authorState) {
      element.style.visibility = 'visible'
      element.setAttribute('aria-hidden', 'false')
    }
    if (transitioned) element.style.transition = 'all 1s'
    const onPointerDown = () => { proof.formPointerDowns += 1 }
    element.addEventListener('pointerdown', onPointerDown)
    const observer = new MutationObserver(() => {
      const held = element.hasAttribute('data-munari-held')
      if (held === (holdChanges.at(-1)?.held ?? false)) return
      holdChanges.push({ held, at: performance.now(), presentation: presentations.at(-1), visibility: getComputedStyle(element).visibility, state: formState(element) })
    })
    observer.observe(element, { attributes: true, attributeFilter: ['data-munari-held'] })
    setForm(element)
    return () => {
      observer.disconnect()
      element.removeEventListener('pointerdown', onPointerDown)
    }
  }, [])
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
        <ElementSurface canvasId={id} element={form} inScene={inScene} onFrame={shifted ? shiftRight : undefined}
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
