// The idle-render grid fixture: twelve Surfaces on one canvas, on either
// entry, in the scene or on the page, under an ancestor translated by
// `?shift=` CSS px on both axes. `?grid=off` turns off the page slot's
// device-grid hook (sourcePatches.mjs), so one run compares the page with
// and without it. The first render commits synchronously, so its time
// includes every layout effect, the hook's first read among them. A read in a
// layout effect forces style and layout that the first frame would run
// anyway, so the fixture also times the commit through to the second
// animation frame after it, by which the first frame has been produced.
import { useId, type CSSProperties, type ReactNode } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import '@petepetrash/munari/style.css'

const query = new URLSearchParams(location.search)
const entry = query.get('entry') === 'gpu' ? 'gpu' : 'root'
const shift = Number(query.get('shift') ?? '0')
const inScene = query.get('inScene') !== '0'
Object.assign(globalThis, { __idleRenderGrid: query.get('grid') })
const CARDS = 12

interface EntryParts {
  Surface: (props: { canvasId: string; inScene: boolean; children: ReactNode }) => ReactNode
  SurfaceCanvas: (props: { id: string; style: CSSProperties }) => ReactNode
}

async function load(): Promise<EntryParts> {
  if (entry === 'gpu') {
    const gpu = await import('@petepetrash/munari/gpu')
    return { Surface: (props) => <gpu.Surface {...props} />, SurfaceCanvas: (props) => <gpu.SurfaceCanvas {...props} /> }
  }
  const root = await import('@petepetrash/munari')
  return { Surface: (props) => <root.Surface {...props} />, SurfaceCanvas: (props) => <root.SurfaceCanvas {...props} /> }
}

function App({ parts: { Surface, SurfaceCanvas } }: { parts: EntryParts }) {
  const canvasId = useId()
  return (
    <main>
      <SurfaceCanvas id={canvasId} style={{ position: 'absolute', inset: 0 }} />
      <div className="cards" style={{ transform: shift ? `translate(${shift}px, ${shift}px)` : undefined }}>
        {Array.from({ length: CARDS }, (_, index) => (
          <Surface key={index} canvasId={canvasId} inScene={inScene}>
            <div className="card">
              <strong>Card {index + 1}</strong>
              <div>Nothing here changes while the page is idle.</div>
            </div>
          </Surface>
        ))}
      </div>
    </main>
  )
}

const slots = () => [...document.querySelectorAll<HTMLElement>('[data-munari-page], [data-gpu-page-slot]')]

const grid = {
  slots: () => slots().length,
  hidden: () => slots().filter((slot) => getComputedStyle(slot).visibility === 'hidden').length,
  offset: () => slots().filter((slot) => slot.style.translate !== '').length,
  mountMs: () => NaN,
  firstFrameMs: () => NaN,
}
Object.assign(window, { __grid: grid })

const container = document.getElementById('root')
if (!container) throw new Error('idle-render grid fixture: #root is missing')
const parts = await load()
const root = createRoot(container)
const mountStart = performance.now()
flushSync(() => root.render(<App parts={parts} />))
const mountMs = performance.now() - mountStart
grid.mountMs = () => mountMs
requestAnimationFrame(() => requestAnimationFrame(() => {
  const firstFrameMs = performance.now() - mountStart
  grid.firstFrameMs = () => firstFrameMs
}))
