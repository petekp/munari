// Scroll draws fixture — one small page per layout of scrollDraws.mjs, drawn by
// either binding: `?renderer=gpu|three&layout=<name>`.
//
// The three.js pages hold their card in a SceneSurface. Such a card has no page
// box, so nothing but the canvas's scroll listener can ask for its frames. R3F's
// own scroll listener is off here: it draws once each time the window rests for
// 50 ms, which on a slow machine is after every step.
//
// Ownership: scrollDraws.mjs owns the scrolls and what each layout must draw.
import { useFrame } from '@react-three/fiber'
import { useEffect, type CSSProperties } from 'react'
import { createRoot } from 'react-dom/client'
import { SceneSurface, SurfaceCanvas as ThreeCanvas } from '@petepetrash/munari'
import { Surface, SurfaceCanvas as GpuCanvas, getGpuHostStats } from '@petepetrash/munari/gpu'
import '@petepetrash/munari/style.css'

const CANVAS_ID = 'scroll-draws'
const params = new URLSearchParams(window.location.search)
const renderer = params.get('renderer') ?? 'gpu'
const layout = params.get('layout') ?? 'over'

interface Layout {
  readonly canvas: CSSProperties
  /** Where the scrolling box stands. Without one, the page scrolls. */
  readonly boxLeft: number | null
}
interface Seen {
  offset: number | null
  shown: boolean
}

const CORNER = { left: 0, top: 0, width: 400, height: 300 }
/** Left of the window, where a closed drawer waits. */
const PARKED_LEFT = -500
const layouts = new Map<string, Layout>([
  ['over', { canvas: { position: 'fixed', inset: 0 }, boxLeft: 0 }],
  ['empty', { canvas: { position: 'fixed', inset: 0 }, boxLeft: 0 }],
  ['beside', { canvas: { position: 'fixed', ...CORNER }, boxLeft: 450 }],
  ['page', { canvas: { position: 'absolute', ...CORNER, top: 200 }, boxLeft: null }],
  ['quiet', { canvas: { position: 'absolute', ...CORNER, top: 200 }, boxLeft: null }],
  ['view', { canvas: { position: 'absolute', ...CORNER, top: 200 }, boxLeft: null }],
  ['view-below', { canvas: { position: 'absolute', ...CORNER, top: 200, height: 3000 }, boxLeft: null }],
  ['pinned', { canvas: { position: 'absolute', ...CORNER, top: 200 }, boxLeft: null }],
  ['quiet-over', { canvas: { position: 'fixed', inset: 0 }, boxLeft: 0 }],
  ['lit', { canvas: { position: 'absolute', ...CORNER, top: 200 }, boxLeft: null }],
  ['long', { canvas: { position: 'absolute', ...CORNER, height: 3000 }, boxLeft: 0 }],
  ['drawer', { canvas: { position: 'fixed', ...CORNER, left: PARKED_LEFT }, boxLeft: PARKED_LEFT }],
])
const chosen = layouts.get(layout)
if (!chosen) throw new Error(`No layout is named ${layout}`)
const { canvas: canvasStyle, boxLeft } = chosen
const hasCard = layout !== 'empty'
const runsAppCode = !['pinned', 'quiet', 'quiet-over', 'lit', 'view', 'view-below'].includes(layout)
const hasView = layout.startsWith('view')
/** From the canvas's top. Below, it starts 15 px under the window. */
const viewTop = layout === 'view-below' ? 515 : 20
const isLit = layout === 'lit'
const drawerPart = layout === 'drawer' ? '' : undefined

const offset = () => document.querySelector('[data-box]')?.scrollTop ?? window.scrollY
const seen: Seen = { offset: null, shown: !hasCard }
const readOffset = () => { seen.offset = offset() }
const show = () => { seen.shown = true }
/** Where the live card stands on the canvas. three.js holds it there for the pointer; /gpu does so only under one. */
const cardTop = () => {
  if (renderer !== 'three' || !hasCard) return 0
  const [card, canvas] = [document.querySelector('[data-card]'), document.querySelector('canvas')]
  if (!card || !canvas) throw new Error('The page has no card or no canvas')
  return card.getBoundingClientRect().top - canvas.getBoundingClientRect().top
}

Object.assign(window, {
  __scrollDrawsPage: {
    seen,
    offset,
    cardTop,
    framePending: () => getGpuHostStats(CANVAS_ID)?.framePending ?? false,
    moveDrawer(open: boolean) {
      for (const part of document.querySelectorAll<HTMLElement>('[data-drawer]')) part.style.left = open ? '0px' : `${PARKED_LEFT}px`
    },
  },
})

function Card() {
  return <div data-card="" style={{ width: 80, height: 60, background: '#ff2a6d' }} />
}

function GpuViewPage() {
  return (
    <>
      <div style={{ ...canvasStyle, padding: 20, boxSizing: 'border-box' }}>
        <Surface.Root canvasId={CANVAS_ID} inScene>
          <Surface.HTML onPresentationChange={(presentation) => { if (presentation === 'scene') show() }}>
            <Card />
          </Surface.HTML>
          <Surface.View style={{ position: 'absolute', left: 200, top: viewTop, width: 80 }} />
        </Surface.Root>
      </div>
      <GpuCanvas id={CANVAS_ID} frameloop="demand" pointerMode="surfaces" softwareRendering="allow" style={{ ...canvasStyle }} />
    </>
  )
}

function GpuPage() {
  const cardAt: CSSProperties = { ...canvasStyle, padding: 20, boxSizing: 'border-box', position: layout === 'pinned' ? 'fixed' : canvasStyle.position }
  return (
    <>
      {hasCard ? (
        <div style={cardAt} data-drawer={drawerPart}>
          <Surface canvasId={CANVAS_ID} inScene onFrame={runsAppCode ? readOffset : undefined} onPresentationChange={(presentation) => { if (presentation === 'scene') show() }}>
            <Card />
          </Surface>
        </div>
      ) : null}
      <div style={canvasStyle} data-drawer={drawerPart}>
        <GpuCanvas id={CANVAS_ID} frameloop="demand" pointerMode="surfaces" softwareRendering="allow" style={{ position: 'absolute', inset: 0 }} />
      </div>
    </>
  )
}

function ReadsOffset() {
  useFrame(readOffset)
  return null
}

function ThreePage() {
  return (
    <div style={canvasStyle} data-drawer={drawerPart}>
      <ThreeCanvas id={CANVAS_ID} frameloop="demand" pointerMode="surfaces" softwareRendering="allow" resize={{ scroll: false }} orthographic={!isLit} camera={isLit ? undefined : { position: [0, 0, 20], near: 0.1, far: 100 }}>
        {runsAppCode ? <ReadsOffset /> : null}
        {hasCard ? (
          <SceneSurface.Root onReady={show} finish={isLit ? {} : undefined}>
            <SceneSurface.HTML size={[80, 60]}><Card /></SceneSurface.HTML>
            <SceneSurface.Mesh placement="manual" scale={[80, 60, 1]} />
          </SceneSurface.Root>
        ) : null}
      </ThreeCanvas>
    </div>
  )
}

const gpuPage = hasView ? <GpuViewPage /> : <GpuPage />
const page = renderer === 'gpu' ? gpuPage : <ThreePage />

function App() {
  useEffect(() => { document.body.style.margin = '0' }, [])
  return (
    <div style={{ height: 4000 }}>
      {boxLeft === null ? null : (
        <div data-box="" data-drawer={drawerPart} style={{ position: 'fixed', ...CORNER, left: boxLeft, overflow: 'auto', zIndex: -1 }}>
          <div style={{ height: 4000 }} />
        </div>
      )}
      {page}
    </div>
  )
}

const root = document.getElementById('root')
if (!root) throw new Error('The scroll draws fixture needs a #root element')
createRoot(root).render(<App />)
