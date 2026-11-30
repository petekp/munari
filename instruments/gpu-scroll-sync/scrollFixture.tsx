// Scroll-sync probe fixture — compares WebGPU `<Surface>` vertical position
// against an adjacent native DOM reference stripe across a 4200px scrolling grid.
import { createRoot } from 'react-dom/client'
import { Surface, SurfaceCanvas, paintStats } from '@petepetrash/munari/gpu'
import '@petepetrash/munari/style.css'

Object.assign(window, {
  __scrollProbeStats() {
    const vh = window.innerHeight
    let visibleCards = 0
    let visibleBareDom = 0
    for (const slot of document.querySelectorAll<HTMLElement>('[data-gpu-page-slot]')) {
      const r = slot.getBoundingClientRect()
      if (r.bottom <= 0 || r.top >= vh) continue
      visibleCards++
      if (getComputedStyle(slot).visibility !== 'hidden') visibleBareDom++
    }
    const active = paintStats()
    return {
      activeSources: active.length,
      labels: active.map((s) => s.label),
      visibleCards,
      visibleBareDom,
    }
  },
})

const ROWS = 24
const ROW_H = 160
const GAP = 16
const params = new URLSearchParams(window.location.search)
const mode = params.get('mode') ?? 'window'

function Card({ index }: { readonly index: number }) {
  return (
    <div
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
      }}
    >
      <div
        data-gpu-stripe={index}
        style={{ width: 220, height: 24, background: '#ff2a6d', borderRadius: 4 }}
      />
    </div>
  )
}

function GridRows() {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: GAP, padding: '24px 60px' }}>
      {Array.from({ length: ROWS }, (_, i) => (
        <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 40, height: ROW_H }}>
          <div
            data-dom-stripe={i}
            style={{ width: 140, height: 24, background: '#ff2a6d', borderRadius: 4, flex: 'none' }}
          />
          <Surface canvasId="scroll-sync" inScene>
            <Card index={i} />
          </Surface>
        </div>
      ))}
    </div>
  )
}

function App() {
  if (mode === 'fixed') {
    return (
      <div style={{ minHeight: '100vh', background: '#0b0d12', color: '#fff' }}>
        <SurfaceCanvas
          id="scroll-sync"
          frameloop="demand"
          pointerMode="surfaces"
          softwareRendering="allow"
          style={{ position: 'fixed', inset: 0, pointerEvents: 'none' }}
        />
        <GridRows />
      </div>
    )
  }

  if (mode === 'nested') {
    return (
      <div data-scroll-root="" style={{ height: '100vh', overflow: 'auto', background: '#0b0d12', color: '#fff' }}>
        <SurfaceCanvas id="scroll-sync" frameloop="demand" pointerMode="surfaces" softwareRendering="allow">
          <GridRows />
        </SurfaceCanvas>
      </div>
    )
  }

  return (
    <div style={{ background: '#0b0d12', color: '#fff' }}>
      <SurfaceCanvas id="scroll-sync" frameloop="demand" pointerMode="surfaces" softwareRendering="allow">
        <GridRows />
      </SurfaceCanvas>
    </div>
  )
}

createRoot(document.getElementById('root')!).render(<App />)
