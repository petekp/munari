// Surface width fixture — one /gpu Surface without `size` in each kind of
// container. Every card wraps its text and ends in a red box at its right
// edge, so a wrong width changes the picture, the card's height or both.

import { createRoot } from 'react-dom/client'
import { Surface, SurfaceCanvas, captureEngine, getGpuHostStats, type SurfacePresentation } from '@petepetrash/munari/gpu'
import { enableSnapdomCapture } from '@petepetrash/munari/snapdom'
import '@petepetrash/munari/style.css'

const params = new URLSearchParams(location.search)
if (params.has('snapdom')) enableSnapdomCapture({ always: true })
const inScene = !params.has('page')
const id = 'width-board'
const layouts = ['block', 'padded', 'column', 'flexible', 'capped', 'html', 'row', 'grid', 'fit', 'shared', 'squeezed'] as const
const shown: Record<string, SurfacePresentation> = {}

Object.assign(window, {
  board: { engine: captureEngine().name, stats: () => getGpuHostStats(id), shown, layouts },
})

const styles = `
  body { margin: 0; background: #fff; font: 15px/20px Arial, sans-serif }
  main { display: grid; gap: 12px; padding: 12px }
  main > * { min-width: 0 }
  .padded > * { padding: 0 10px }
  .column { display: flex; flex-direction: column }
  .row, .flexible { display: flex; gap: 8px }
  .row > [data-munari-surface-element], .flexible > [data-munari-surface-element] { flex: 1 }
  .flexible > [data-munari-surface-element] { min-width: 0 }
  .shared, .squeezed { display: flex; gap: 8px }
  .shared > * { flex: 1 1 auto }
  .squeezed > * { min-width: 0 }
  .grid { display: grid; grid-template-columns: 1fr 40px; gap: 8px }
  .fit, .capped { justify-self: start }
  .capped { max-width: 100% }
  .beside { width: 40px; background: #ccc }
  .card { display: flex; align-items: center; background: #dce8f8; color: #123 }
  .card p { flex: 1; margin: 6px }
  .card i { width: 14px; height: 14px; margin: 4px; background: #d03020 }
`

function Card({ name }: { name: string }) {
  return <div className="card" data-card={name}><p>{name === 'fit' || name === 'capped' ? 'This card is only as wide as the text in it needs' : 'This card is as wide as the space the page gives it'}</p><i /></div>
}

function Board() {
  return <main>
    <style>{styles}</style>
    {layouts.map(name => {
      const report = (presentation: SurfacePresentation) => { shown[name] = presentation }
      return <div key={name} className={name}>
        {name === 'html'
          ? <Surface.Root canvasId={id} inScene={inScene}><Surface.HTML onPresentationChange={report}><Card name={name} /></Surface.HTML></Surface.Root>
          : <Surface canvasId={id} inScene={inScene} onPresentationChange={report}><Card name={name} /></Surface>}
        {(name === 'shared' || name === 'squeezed') && <div>Words beside it</div>}
        {(name === 'row' || name === 'flexible' || name === 'grid') && <div className="beside" />}
      </div>
    })}
    <SurfaceCanvas id={id} style={{ position: 'fixed', inset: 0 }} />
  </main>
}

const root = document.getElementById('root')
if (!root) throw new Error('The fixture page has no #root')
createRoot(root).render(<Board />)
