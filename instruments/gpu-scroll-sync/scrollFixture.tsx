// Scroll-sync probe fixture — compares where the scene draws a `/gpu` Surface
// against an adjacent native DOM reference stripe across a 4200px scrolling
// grid. The `element-` layouts draw each card through an exclusive
// ElementSurface instead, a copy of a card that stays on the page
// (decisions.md #124, #125).
import { useCallback, useMemo, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { ElementSurface, Surface, SurfaceCanvas, getGpuHostStats, paintStats, type MaterialManifest, type SurfaceFrameContext } from '@petepetrash/munari/gpu'
import { vignetteManifest, type VignetteUniforms } from '../../registry/materials/vignette.material.gen'
import '@petepetrash/munari/style.css'

const ROW_H = 160
const GAP = 16
const params = new URLSearchParams(window.location.search)
const mode = params.get('mode') ?? 'window'
const elementEntry = mode.startsWith('element-')
const layout = elementEntry ? mode.slice('element-'.length) : mode
// The deliberate fault of the element layouts: a canvas fixed over the page
// draws the copies, which the placement refusal forbids. A served patch
// (sourcePatches.mjs) lifts the refusal while this flag is set.
if (elementEntry && layout === 'fixed') Object.assign(window, { __scrollSyncPlacementFault: true })

// `?effects=` puts three rows that stay resident through a short scroll on
// the page. `plain` gives their Surfaces nothing more. The others give each a
// custom material and an onFrame: `quiet` reads nothing of the canvas's
// position, `viewport` reads `ctx.viewport.top` in onFrame, and `keylit`
// marks the material as reading the key light position, as a manifest
// compiled before the flag existed does. `raised` keeps the whole grid and
// holds each card 60 px above the page.
const effects = params.get('effects')
const ROWS = effects && effects !== 'raised' ? 3 : 24
const effectsMaterial: MaterialManifest<VignetteUniforms> = effects === 'keylit' ? { ...vignetteManifest, readsKeyLightPosition: true } : vignetteManifest
const raise = (ctx: SurfaceFrameContext) => { ctx.pose.z = 60 }
const effectsFrame = (ctx: SurfaceFrameContext<VignetteUniforms>) => {
  void ctx.pose
  if (effects === 'viewport') void ctx.viewport.top
}

// What the scene stands in for on the page: a Surface's page slot, or the card an ElementSurface copies.
/** Each ElementSurface's presentation and the reason it is not in the scene, so a wait that times out can name it. */
const elementStatuses: string[] = []
// A copy clones its card's attributes, so only the grid's own cards count.
const HELD_SELECTOR = elementEntry ? '[data-scroll-grid] [data-element-card]' : '[data-gpu-page-slot]'

Object.assign(window, {
  __scrollProbeHost: () => getGpuHostStats('scroll-sync'),
  __scrollProbeStats() {
    const vh = window.innerHeight
    const held = document.querySelectorAll<HTMLElement>(HELD_SELECTOR)
    let visibleBareDom = 0
    for (const node of held) {
      const r = node.getBoundingClientRect()
      if (r.bottom <= 0 || r.top >= vh) continue
      if (getComputedStyle(node).visibility !== 'hidden') visibleBareDom++
    }
    const active = paintStats()
    return {
      activeSources: active.length,
      labels: active.map((s) => s.label),
      heldNodes: held.length,
      elementStatuses: elementStatuses.slice(0, 4),
      firstHidden: held[0] ? getComputedStyle(held[0]).visibility === 'hidden' : false,
      visibleBareDom,
    }
  },
})

function Card({ index, cardRef }: { readonly index: number; readonly cardRef?: (node: HTMLDivElement | null) => void }) {
  return (
    <div
      ref={cardRef}
      data-element-card={elementEntry ? index : undefined}
      style={{
        width: 300,
        height: ROW_H,
        boxSizing: 'border-box',
        background: '#161b24',
        border: '1px solid #334155',
        borderRadius: 12,
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'center',
        alignItems: 'center',
        flex: 'none',
      }}
    >
      <div
        data-gpu-stripe={index}
        style={{ width: 220, height: 24, background: '#ff2a6d', borderRadius: 4 }}
      />
    </div>
  )
}

const surfaceEffects = effects === null || effects === 'plain' ? {} : effects === 'raised' ? { onFrame: raise } : { material: effectsMaterial, onFrame: effectsFrame }

function GridRows({ onCard }: { readonly onCard: (index: number, node: HTMLDivElement | null) => void }) {
  // One callback per card for the page's life: a new ref callback each render
  // detaches the card and attaches it again, and each of those sets state.
  const cardRefs = useMemo(() => Array.from({ length: ROWS }, (_, i) => (node: HTMLDivElement | null) => onCard(i, node)), [onCard])
  return (
    <div data-scroll-grid="" style={{ display: 'flex', flexDirection: 'column', gap: GAP, padding: '24px 60px' }}>
      {Array.from({ length: ROWS }, (_, i) => (
        <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 40, height: ROW_H }}>
          <div
            data-dom-stripe={i}
            style={{ width: 140, height: 24, background: '#ff2a6d', borderRadius: 4, flex: 'none' }}
          />
          {elementEntry ? (
            <Card index={i} cardRef={cardRefs[i]} />
          ) : (
            <Surface canvasId="scroll-sync" inScene {...surfaceEffects}>
              <Card index={i} />
            </Surface>
          )}
        </div>
      ))}
      {effects ? <div style={{ height: 2400 }} /> : null}
    </div>
  )
}

function App() {
  const [cards, setCards] = useState<readonly (HTMLDivElement | null)[]>(() => Array.from({ length: ROWS }, () => null))
  const onCard = useCallback((index: number, node: HTMLDivElement | null) =>
    setCards((current) => (current[index] === node ? current : current.map((card, i) => (i === index ? node : card)))), [])
  const copies = elementEntry
    ? cards.map((card, i) => <ElementSurface key={i} canvasId="scroll-sync" element={card} inScene onStatusChange={(status) => { elementStatuses[i] = `${status.presentation} ${status.reason ?? status.waitingFor ?? 'ready'}` }} />)
    : null

  if (layout === 'fixed') {
    return (
      <div style={{ minHeight: '100vh', background: '#0b0d12', color: '#fff' }}>
        <SurfaceCanvas
          id="scroll-sync"
          frameloop="demand"
          pointerMode="surfaces"
          softwareRendering="allow"
          style={{ position: 'fixed', inset: 0, pointerEvents: 'none' }}
        />
        <GridRows onCard={onCard} />
        {copies}
      </div>
    )
  }

  if (layout === 'nested') {
    return (
      <div data-scroll-root="" style={{ height: '100vh', overflow: 'auto', background: '#0b0d12', color: '#fff' }}>
        <SurfaceCanvas id="scroll-sync" frameloop="demand" pointerMode="surfaces" softwareRendering="allow">
          <GridRows onCard={onCard} />
        </SurfaceCanvas>
        {copies}
      </div>
    )
  }

  return (
    <div style={{ background: '#0b0d12', color: '#fff' }}>
      <SurfaceCanvas id="scroll-sync" frameloop="demand" pointerMode="surfaces" softwareRendering="allow">
        <GridRows onCard={onCard} />
      </SurfaceCanvas>
      {copies}
    </div>
  )
}

const root = document.getElementById('root')
if (!root) throw new Error('The scroll-sync fixture needs a #root element')
createRoot(root).render(<App />)
