// A filled search field, a button and a number field on one card in the scene, for searchPress.mjs.
// `?binding=gpu` draws it through /gpu instead of three.js, where `?route=relay` relays every press.
// `?engine=snapdom` captures with snapDOM.
import { createRoot } from 'react-dom/client'
import { Surface, SurfaceCanvas } from '@petepetrash/munari'
import { Surface as GpuSurface, SurfaceCanvas as GpuSurfaceCanvas } from '@petepetrash/munari/gpu'
import { enableSnapdomCapture } from '@petepetrash/munari/snapdom'
import '@petepetrash/munari/style.css'

const query = new URLSearchParams(location.search)
if (query.get('engine') === 'snapdom') enableSnapdomCapture({ always: true })

const VIEW = { width: 800, height: 500 }
const CARD = { left: 200, top: 140, width: 300, height: 200 }
const FIELD = { left: 20, top: 40, width: 200, height: 30 }
const BESIDE = { left: 20, top: 110, width: 200, height: 30 }
const NUMBER = { left: 20, top: 155, width: 200, height: 30 }

interface Heard {
  readonly field: string[]
  readonly beside: string[]
}
const heard: Heard = { field: [], beside: [] }
const probe = {
  isInScene: false,
  heard,
  /** Where the scene draws the field's clear button and the middle of the button beside the field. */
  clearAt: { x: CARD.left + FIELD.left + FIELD.width - 11, y: CARD.top + FIELD.top + FIELD.height / 2 },
  besideAt: { x: CARD.left + BESIDE.left + BESIDE.width / 2, y: CARD.top + BESIDE.top + BESIDE.height / 2 },
  /** Where the scene draws the number field's up arrow. */
  upArrowAt: { x: CARD.left + NUMBER.left + NUMBER.width - 11, y: CARD.top + NUMBER.top + NUMBER.height / 3 },
}
declare global {
  interface Window {
    searchPress: typeof probe
  }
}
window.searchPress = probe

const notePresentation = (presentation: string | null) => { probe.isInScene = presentation === 'scene' }
function listen(name: keyof typeof heard, element: HTMLElement | null) {
  if (!element) return
  const stop = new AbortController()
  for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click', 'search']) {
    element.addEventListener(type, () => heard[name].push(type), { signal: stop.signal })
  }
  return () => stop.abort()
}

const content = (
  <div style={{ width: CARD.width, height: CARD.height, position: 'relative', background: '#dfe' }}>
    <input id="field" type="search" aria-label="Search" defaultValue="a query" ref={element => listen('field', element)} style={{ position: 'absolute', boxSizing: 'border-box', ...FIELD }} />
    <button id="beside" type="button" ref={element => listen('beside', element)} style={{ position: 'absolute', ...BESIDE }}>Beside</button>
    <input id="number" type="number" aria-label="Number" defaultValue="5" style={{ position: 'absolute', boxSizing: 'border-box', ...NUMBER }} />
  </div>
)
const slot = { position: 'absolute', left: CARD.left, top: CARD.top, width: CARD.width, height: CARD.height } as const

const root = document.getElementById('root')
if (!root) throw new Error('search press: the page has no #root')
createRoot(root).render(query.get('binding') === 'gpu'
  ? <GpuSurfaceCanvas softwareRendering="allow" frameloop="demand" style={{ position: 'relative', ...VIEW }}>
      <div style={slot}>
        <GpuSurface size={[CARD.width, CARD.height]} pointerRoute={query.get('route') === 'relay' ? 'relay' : 'auto'} onPresentationChange={notePresentation}>{content}</GpuSurface>
      </div>
    </GpuSurfaceCanvas>
  : <main style={{ position: 'relative', ...VIEW }}>
      <div style={slot}>
        <Surface canvasId="search-press" inScene onPresentationChange={notePresentation}>{content}</Surface>
      </div>
      <SurfaceCanvas id="search-press" pointerMode="surfaces" frameloop="demand" softwareRendering="allow" style={{ position: 'absolute', inset: 0 }} />
    </main>)
