// Card ladder page — N identical rounded /gpu Surfaces.
//
// Reads `?count=N&mode=active|scroll|hover`. `active` and `hover` arrange up
// to 64 cards in an 8-column grid (`1268x788` inside `1280x820`) with
// `overscan={-1}` so every Surface stays in view and live. `active` uses
// `frameloop="always"`; `hover` uses `frameloop="demand"` and
// `pointerRoute="relay"` so pointer moves raycast all N Surfaces. `scroll`
// arranges cards in a taller 4-column grid with `frameloop="demand"` and the
// default 320 px overscan to measure real scroll windowing.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Surface, SurfaceCanvas, type SurfacePresentation } from '@petepetrash/munari/gpu'
import '@petepetrash/munari/style.css'

type Mode = 'active' | 'scroll' | 'hover'

const params = new URLSearchParams(window.location.search)
const rawCount = Number(params.get('count') ?? '8')
const count = Number.isInteger(rawCount) && rawCount > 0 ? rawCount : 8
const rawMode = params.get('mode')
const mode: Mode = rawMode === 'scroll' || rawMode === 'hover' ? rawMode : 'active'
const overscan = mode === 'scroll' ? 320 : -1
const frameloop = mode === 'active' ? 'always' : 'demand'
const pointerRoute = mode === 'hover' ? 'relay' : 'auto'

interface CardLadderState {
  ready: boolean
  count: number
  mode: Mode
  overscan: number
  presentationCount: number
  sceneCount: number
  card0Rect: () => DOMRect | null
}

const state: CardLadderState = {
  ready: false,
  count,
  mode,
  overscan,
  presentationCount: 0,
  sceneCount: 0,
  card0Rect: () => null,
}

declare global {
  interface Window {
    __cardLadder: CardLadderState
  }
}
window.__cardLadder = state

function LadderCard({
  index,
  onReport,
  slotRef,
}: {
  index: number
  onReport: (index: number, presentation: SurfacePresentation) => void
  slotRef?: (el: HTMLDivElement | null) => void
}) {
  const row = Math.floor(index / 4) + 1
  const col = (index % 4) + 1
  const handlePresentation = useCallback(
    (presentation: SurfacePresentation) => {
      onReport(index, presentation)
    },
    [index, onReport],
  )
  return (
    <div className="cl-slot" ref={slotRef}>
      <Surface
        inScene
        exclusive
        placement="match-dom"
        pointerRoute={pointerRoute}
        onPresentationChange={handlePresentation}
      >
        <div className="cl-card">
          <span className="cl-label">Row {row} · Col {col}</span>
          <button type="button" className="cl-btn">Card {index + 1}</button>
        </div>
      </Surface>
    </div>
  )
}

function App() {
  const [presentations] = useState(() => new Map<number, SurfacePresentation>())
  const card0Ref = useRef<HTMLDivElement | null>(null)
  const indices = useMemo(() => Array.from({ length: count }, (_, i) => i), [])

  const onReport = useCallback((index: number, presentation: SurfacePresentation) => {
    presentations.set(index, presentation)
    let scene = 0
    for (const value of presentations.values()) {
      if (value === 'scene') scene++
    }
    state.presentationCount = presentations.size
    state.sceneCount = scene
  }, [presentations])

  const setCard0Ref = useCallback((el: HTMLDivElement | null) => {
    card0Ref.current = el
  }, [])

  useEffect(() => {
    state.card0Rect = () => card0Ref.current?.getBoundingClientRect() ?? null
    state.ready = true
  }, [])

  return (
    <>
      <div className="cl-grid" data-layout={mode === 'scroll' ? 'scroll' : 'fit'}>
        {indices.map((index) => (
          <LadderCard
            key={index}
            index={index}
            onReport={onReport}
            slotRef={index === 0 ? setCard0Ref : undefined}
          />
        ))}
      </div>
      <SurfaceCanvas
        pointerMode="surfaces"
        softwareRendering="allow"
        frameloop={frameloop}
        overscan={overscan}
        style={{ position: 'fixed', inset: 0 }}
      />
    </>
  )
}

const root = document.getElementById('root')
if (root) createRoot(root).render(<App />)
