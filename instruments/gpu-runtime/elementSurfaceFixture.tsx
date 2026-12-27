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
// `elementSurfaceCheck.mjs` serves this page in `gate:gpu` and scores it,
// `elementSurfaceHold.mjs` checks its holds, `elementSurfaceTracking.mjs`
// its resizes and its rest, `copyLagCheck.mjs` a copy that falls behind, and
// `elementSurfaceChangeCheck.mjs` a change of element after a frame's draw;
// with `motion=1` a magenta bar runs at the start of the form and a red one
// at its end, and each hold change records where the page shows the red one for `elementSurfaceHold.mjs`'s motion case, which
// lands the Surface and lifts it again with `land()` and `lift()`;
// with `focusBars=1` a magenta bar at the start of the form and a red one
// after hundreds of elements show only while focus is in the form, for
// `elementSurfaceMixedBuild.mjs`, and `copyChanges` times each new copy's arrival;
// `stopAtEnds()` runs the page hold's motion stop on two script animations
// at their ends for its motion-ends case;
// `instruments/element-surface-cost` measures its
// first frame and its frame cost.

import { useEffect, useState, type ComponentProps } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { ElementSurface, getGpuHostStats, simulateGpuDeviceLoss, SurfaceCanvas, type SurfaceFrameContext, type SurfaceStatus } from '@petepetrash/munari/gpu'
import { readMotionPoses, setPageHeld, stopMotionAt } from '@petepetrash/munari/advanced'
import { enableSnapdomCapture } from '@petepetrash/munari/snapdom'
import { FidelityForm, fidelityCss } from './captureFidelityForm'
import { checkboxCss, checkboxProof, checkboxShown, ToggledCheckbox } from './toggledCheckbox'
import { churnedCellInScene, churnEveryFrame, LagGrid, recolorOnce, recordCopyBehind, type CopyBehindChange } from './copyLagGrid'
import { holdFormForeign } from './foreignFormHold'

const id = 'element-surface'
const params = new URLSearchParams(location.search)
if (params.get('engine') === 'snapdom') enableSnapdomCapture({ always: true })
const offsetTop = Number(params.get('top') ?? '0')
// The form inside a scroll container the canvas does not scroll with.
const ownScroller = params.get('scroller') === 'own'
// Page height past the viewport, so the shared scroller can move the form.
const pageHeight = Number(params.get('pageHeight') ?? '0')
// The comparison searches one device pixel in either direction.
const shifted = params.get('fault') === 'shift'
// The author's own inline visibility and aria-hidden, which the hold must give back exactly.
const authorState = params.get('author') === '1'
// A form that transitions every property, so neither a hold nor a release may wait out a visibility transition.
const transitioned = params.get('transition') === '1'
// The form fills a row beside a spacer, so narrowing the spacer resizes the
// form without a change inside it or on an ancestor: only a ResizeObserver
// sees it. `grown=1` starts the spacer already narrowed.
const resizer = params.get('resizer') === '1'
const SPACER_WIDTH = 100
// Half a CSS pixel: one device pixel at scale 2, and a partly covered one at scale 1.
const GROWN_SPACER_WIDTH = SPACER_WIDTH - 0.5
const startsGrown = params.get('grown') === '1'
// The form's note styled `visibility: visible`, which a hold by visibility alone leaves showing.
const visibleChild = params.get('visibleChild') === '1'
// The copy drawn 400 px right of the form, so the page where the form stood shows what the hold left.
const away = params.get('away') === '1'
// The lag grid in place of the form, so `churn` can change it faster than a copy finishes.
const lagging = params.get('lag') === '1'
// A second element, `#other`, the ElementSurface can be pointed at in place of the form.
const changing = params.get('change') === '1'
// A bar sliding without end inside the form, so a copy holds one pose of it.
const moving = params.get('motion') === '1'
// Two bars that show only while focus is in the form, read many slices apart.
const focusBars = params.get('focusBars') === '1'
// Elements between the focus bars: most of ELEMENT_COPY_LIMIT (1,900), so one build runs many frames.
const FOCUS_BAR_FILLER_COUNT = 1_500
const focusBarsCss = '.focus-bar { width: 40px; height: 6px; background: #fff; } #form:focus-within .focus-bar-first { background: #c2c; } #form:focus-within .focus-bar-last { background: #c22; }'

type ElementChoice = 'form' | 'other' | 'none'
interface ElementChange { readonly drawsBefore: number; readonly drawsBeforePaint: number; readonly formHeld: boolean }
let changeAfterDraw: { readonly next: ElementChoice; readonly resolve: (change: ElementChange) => void } | null = null

interface FormState { readonly style: string; readonly inert: boolean; readonly ariaHidden: string | null }
interface HoldChange { readonly held: boolean; readonly at: number; readonly presentation: string | null | undefined; readonly visibility: string; readonly state: FormState; readonly barLeft: number | null }

interface MotionEnd { readonly playState: AnimationPlayState; readonly currentTime: number | null }
const ENDING_DURATION_MS = 2000
// Where stopAtEnds() seeks the reversed animation to start it again: inside its first run, so it runs on.
const REVERSED_RESTART_MS = 1500
const motionEnd = (animation: Animation): MotionEnd => ({ playState: animation.playState, currentTime: animation.currentTime === null ? null : Number(animation.currentTime) })

let bar: HTMLElement | null = null
let firstBar: HTMLElement | null = null
// Elements between the two bars, enough that a copy reads the second bar many slices after the first.
const BAR_FILLER_COUNT = 400
/** Where a bar would stand with no motion, in CSS px of the page. */
const restingLeft = (moved: HTMLElement) => moved.getBoundingClientRect().left - new DOMMatrixReadOnly(getComputedStyle(moved).transform).m41

const formState = (form: HTMLElement): FormState => ({ style: form.style.cssText, inert: form.inert, ariaHidden: form.getAttribute('aria-hidden') })

const statuses: SurfaceStatus[] = []
const presentations: (string | null)[] = []
const holdChanges: HoldChange[] = []
const BAR_TRAVEL_PX = 240
const BAR_PERIOD_MS = 2000
const behindChanges: CopyBehindChange[] = []
/** Each copy that came into the page, by its root's id, with when it first came. */
const copyChanges: { readonly id: string; readonly at: number }[] = []
let stopChurn = () => {}
const heldTeardowns: (() => void)[] = []
let holdingTeardowns = false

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
  behindChanges,
  copyChanges,
  checkbox: checkboxProof,
  lift() {},
  /** lift(), committed before it returns, so the commit's writes land in the caller's task. */
  liftNow() {},
  /** Starts or stops changing the lag grid on every frame. */
  churn(on: boolean) {
    stopChurn()
    stopChurn = on ? churnEveryFrame('form') : () => {}
  },
  changeOnce: () => recolorOnce('form'),
  formPointerDowns: 0,
  formState: () => { const form = document.getElementById('form'); return form ? formState(form) : null },
  loseDevice: () => simulateGpuDeviceLoss(id),
  releasedVisibility: () => releasedVisibility(),
  holdFormForeign,
  land() {},
  attachedAt: 0,
  firstSceneAt: 0,
  attach() {},
  detach() {},
  cover(_on: boolean) {},
  scroller: () => document.getElementById('scroller'),
  /** Narrows the spacer, so the form grows by half a CSS pixel. */
  grow() {
    const spacer = document.getElementById('spacer')
    if (!spacer) throw new Error('grow() needs the resizer layout')
    spacer.style.width = `${GROWN_SPACER_WIDTH}px`
  },
  /** Writes an attribute on the form that changes nothing it shows, so the copy rebuilds unchanged. */
  touch() {
    const form = document.getElementById('form')
    if (!form) throw new Error('touch() needs the form')
    form.dataset.touched = String(Number(form.dataset.touched ?? '0') + 1)
  },
  /** Bumps the ElementSurface's refreshKey, which rebuilds the copy and changes nothing in the page. */
  refresh() {},
  /** Where the magenta first bar and the red last bar would stand with no motion. */
  barRests: () => ({ first: firstBar && restingLeft(firstBar), last: bar && restingLeft(bar) }),
  /** The play state of the red bar's motion. */
  barPlayState: () => bar?.getAnimations()[0]?.playState ?? null,
  /**
   * The gate's served surfaceRuntime and surfaceTick hand a landed Surface's
   * teardown here. While holdTeardowns(true) is in force it waits for
   * releaseTeardowns(), so the copy built after a landing is set while the
   * landed source still stands, and the next lift starts a new one.
   */
  deferTeardown(teardown: () => void) {
    if (holdingTeardowns) heldTeardowns.push(teardown)
    else teardown()
  },
  holdTeardowns(holding: boolean) { holdingTeardowns = holding },
  heldTeardownCount: () => heldTeardowns.length,
  /** Consecutive settled frames, counted by the hold motion case. */
  settledFrames: 0,
  releaseTeardowns() {
    for (const teardown of heldTeardowns.splice(0)) teardown()
  },
  /**
   * Runs a finite animation to its end and an endless one played in reverse
   * back to zero, records their times as a copy does, and starts each again:
   * the finite one by play(), the reversed one by a seek. Then stops them at
   * the recorded times as the page hold does and releases them, reporting
   * each animation held, then two frames after the release, and whether the
   * release threw.
   */
  async stopAtEnds() {
    const root = document.createElement('div')
    document.body.append(root)
    const box = () => {
      const element = document.createElement('div')
      element.style.cssText = 'width:20px;height:6px;background:#2a2'
      root.append(element)
      return element
    }
    const keyframes = [{ transform: 'translateX(0)' }, { transform: 'translateX(200px)' }]
    const finite = box().animate(keyframes, { duration: ENDING_DURATION_MS, fill: 'forwards' })
    finite.currentTime = ENDING_DURATION_MS - 100
    const reversed = box().animate(keyframes, { duration: ENDING_DURATION_MS, iterations: Infinity, fill: 'both' })
    reversed.currentTime = 100
    reversed.playbackRate = -1
    await Promise.all([finite.finished, reversed.finished])
    const poses = readMotionPoses(root.getAnimations({ subtree: true }))
    finite.play()
    reversed.currentTime = REVERSED_RESTART_MS
    const stopped = stopMotionAt(root, poses)
    const held = { finite: motionEnd(finite), reversed: motionEnd(reversed) }
    let threw: string | null = null
    try {
      stopped.resume()
    } catch (error) {
      threw = String(error)
    }
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    const released = { finite: motionEnd(finite), reversed: motionEnd(reversed) }
    root.remove()
    return { held, released, threw }
  },
  /** The ids of the copy roots in the page, which change with each build. */
  copyBuilds: () => Array.from(document.querySelectorAll('[data-api-snapshot$="-0"]'), node => node.getAttribute('data-api-snapshot')).join(' '),
  changeElement(_next: ElementChoice) {},
  /** Points the ElementSurface at `next` in a microtask after a frame's draw, as an onFrame-driven update does, and reports the canvas's draws before that paint. */
  changeElementAfterDraw: (next: ElementChoice) => new Promise<ElementChange>((resolve) => { changeAfterDraw = { next, resolve } }),
  stats: () => getGpuHostStats(id),
  settled: () => { const stats = getGpuHostStats(id); return stats.workClaims === 0 && !stats.framePending },
}
Object.assign(window, { elementSurfaceProof: proof })

const shiftRight = (ctx: SurfaceFrameContext) => ctx.setPose({ ...ctx.pose, x: ctx.pose.x + 1 / ctx.viewport.dpr })
const moveAway = (ctx: SurfaceFrameContext) => ctx.setPose({ ...ctx.pose, x: ctx.pose.x + 400 })

function changeElementAfterDraw(): boolean {
  const change = changeAfterDraw
  if (!change) return false
  changeAfterDraw = null
  queueMicrotask(() => {
    const drawsBefore = proof.stats().renderCount
    proof.changeElement(change.next)
    queueMicrotask(() => change.resolve({
      drawsBefore,
      drawsBeforePaint: proof.stats().renderCount,
      formHeld: document.getElementById('form')?.hasAttribute('data-munari-held') ?? false,
    }))
  })
  return true
}

/** The ElementSurface, whose refreshKey proof.refresh() bumps without rendering the form again, which rewrites its inputs. */
function RefreshedSurface(props: ComponentProps<typeof ElementSurface>) {
  const [refreshKey, setRefreshKey] = useState(0)
  proof.refresh = () => flushSync(() => setRefreshKey((key) => key + 1))
  return <ElementSurface {...props} refreshKey={refreshKey} />
}

function ElementSurfaceFixture() {
  const [attached, attach] = useState(params.get('attach') !== 'later')
  const [covered, cover] = useState(false)
  const [inScene, setInScene] = useState(true)
  const [form, setForm] = useState<HTMLElement | null>(null)
  const [other, setOther] = useState<HTMLElement | null>(null)
  const [choice, choose] = useState<ElementChoice>('form')
  proof.changeElement = (next) => flushSync(() => choose(next))
  const element = choice === 'form' ? form : choice === 'other' ? other : null
  proof.attach = () => {
    if (attached) return
    proof.attachedAt = performance.now()
    proof.firstSceneAt = 0
    attach(true)
  }
  proof.detach = () => attach(false)
  proof.land = () => setInScene(false)
  proof.lift = () => setInScene(true)
  proof.liftNow = () => flushSync(() => setInScene(true))
  proof.cover = cover
  useEffect(() => {
    const element = document.getElementById('form')
    if (!element) throw new Error('The ElementSurface fixture renders no #form')
    if (authorState) {
      element.style.visibility = 'visible'
      element.setAttribute('aria-hidden', 'false')
    }
    if (transitioned) element.style.transition = 'all 1s'
    if (visibleChild) element.querySelector('p')?.style.setProperty('visibility', 'visible')
    if (moving) {
      const barStyle = `width:40px;height:6px;animation:element-surface-bar ${BAR_PERIOD_MS}ms linear infinite;`
      firstBar = document.createElement('div')
      firstBar.style.cssText = `${barStyle}background:#c2c`
      const filler = document.createElement('div')
      filler.style.cssText = 'height:0;overflow:hidden'
      filler.append(...Array.from({ length: BAR_FILLER_COUNT }, () => document.createElement('i')))
      bar = document.createElement('div')
      bar.style.cssText = `${barStyle}background:#c22`
      element.prepend(firstBar, filler)
      element.append(bar)
    }
    let copies: MutationObserver | null = null
    if (focusBars) {
      const focusBar = (end: string) => Object.assign(document.createElement('div'), { className: `focus-bar focus-bar-${end}` })
      // The filler and the last bar are siblings, so a copy, which reads level by level, reaches the bar after every filler.
      const deep = document.createElement('div')
      deep.style.cssText = 'font-size:0;line-height:0'
      deep.append(...Array.from({ length: FOCUS_BAR_FILLER_COUNT }, () => document.createElement('i')), focusBar('last'))
      element.prepend(focusBar('first'))
      element.append(deep)
      const seen = new Set<string>()
      copies = new MutationObserver(() => {
        for (const id of proof.copyBuilds().split(' ')) {
          if (id === '' || seen.has(id)) continue
          seen.add(id)
          copyChanges.push({ id, at: performance.now() })
        }
      })
      copies.observe(document.body, { subtree: true, childList: true, attributeFilter: ['data-api-snapshot'] })
    }
    const onPointerDown = () => { proof.formPointerDowns += 1 }
    element.addEventListener('pointerdown', onPointerDown)
    const observer = new MutationObserver(() => {
      const held = element.hasAttribute('data-munari-held')
      if (held === (holdChanges.at(-1)?.held ?? false)) return
      holdChanges.push({ held, at: performance.now(), presentation: presentations.at(-1), visibility: getComputedStyle(element).visibility, state: formState(element), barLeft: bar?.getBoundingClientRect().left ?? null })
    })
    observer.observe(element, { attributes: true, attributeFilter: ['data-munari-held'] })
    setForm(element)
    return () => {
      observer.disconnect()
      copies?.disconnect()
      element.removeEventListener('pointerdown', onPointerDown)
    }
  }, [])
  const formElement = lagging ? <LagGrid id="form" /> : <FidelityForm>{checkboxShown && <ToggledCheckbox />}</FidelityForm>
  const content = resizer
    ? (
      <div style={{ display: 'flex', width: 320 + SPACER_WIDTH }}>
        {formElement}
        <div id="spacer" style={{ flex: 'none', width: startsGrown ? GROWN_SPACER_WIDTH : SPACER_WIDTH }} />
      </div>
    )
    : formElement
  return (
    <div id="scroller" style={{ position: 'fixed', inset: 0, overflowY: 'auto' }}>
      <style>{`${fidelityCss} #form { will-change: transform; } @keyframes element-surface-bar { to { transform: translateX(${BAR_TRAVEL_PX}px) } }${resizer ? ' #form { width: auto; flex: 1 1 0; }' : ''}${focusBars ? focusBarsCss : ''}${checkboxShown ? checkboxCss : ''}`}</style>
      <SurfaceCanvas id={id} frameloop="demand" pointerMode="surfaces" softwareRendering="allow"
        style={{ minHeight: '100%', height: pageHeight || undefined }} onReady={() => { proof.ready = true }}>
        <div id="column" style={{ paddingTop: 40 + offsetTop, paddingLeft: 40 }}>
          {ownScroller ? <div style={{ overflowY: 'auto', height: 300 }}>{content}</div> : content}
          {changing && (
            <div id="other" ref={setOther} style={{ width: 320, height: 80, marginTop: 16, padding: 12, boxSizing: 'border-box', background: '#eef3ff', font: '16px/1.4 sans-serif', color: '#111' }}>
              Another element the Surface can draw.
            </div>
          )}
        </div>
        {covered && <div style={{ position: 'absolute', inset: 0, zIndex: 5, background: '#fff' }} />}
      </SurfaceCanvas>
      {attached && (
        <RefreshedSurface canvasId={id} element={element} inScene={inScene} onFrame={shifted ? shiftRight : away ? moveAway : changing ? changeElementAfterDraw : undefined}
          onStatusChange={(status) => {
            proof.statuses.push(status)
            recordCopyBehind(behindChanges, status.copyBehind, () => churnedCellInScene('form'))
          }}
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
