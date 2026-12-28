// Surface.View probe — a single two-row control board. Markers have different
// colors so the browser can identify both the visible crop and the input owner.

import { StrictMode, useState, type PointerEvent } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { Surface, SurfaceCanvas, captureEngine, getGpuHostStats, paintStats, stepGpuFrame, type SurfacePresentation } from '@petepetrash/munari/gpu'
import { enableSnapdomCapture } from '@petepetrash/munari/snapdom'
import '@petepetrash/munari/style.css'

const params = new URLSearchParams(location.search)
if (params.has('snapdom')) enableSnapdomCapture({ always: true })
const id = 'view-board'
interface BoardEvent {
  type: string
  control: string
  x: number
  y: number
  pointer: string
}

interface BoardProbe {
  engine: string
  stats: () => ReturnType<typeof getGpuHostStats>
  sources: () => number
  step: () => ReturnType<typeof stepGpuFrame>
  manual: (enabled: boolean) => void
  events: BoardEvent[]
  presentation: SurfacePresentation
  views: (visible: boolean) => void
  scene: (enabled: boolean) => void
  remove: () => void
  restore: () => void
  retarget: () => void
}

const sample: BoardProbe = {
  engine: captureEngine().name,
  stats: () => getGpuHostStats(id),
  sources: () => paintStats().length,
  step: () => stepGpuFrame(id),
  manual: (_enabled: boolean) => {},
  events: [],
  presentation: null,
  views: (_visible: boolean) => {},
  scene: (_enabled: boolean) => {},
  remove: () => {},
  restore: () => {},
  retarget: () => {},
}

Object.assign(window, { board: sample })

function Controls() {
  const [selected, select] = useState(false)
  const log = (event: PointerEvent<HTMLButtonElement>) => {
    const { currentTarget, type, buttons, clientX, clientY, pointerType } = event
    if (type === 'pointermove' && !buttons) return
    const r = currentTarget.getBoundingClientRect()
    sample.events.push({ type, control: currentTarget.id, x: clientX - r.left, y: clientY - r.top, pointer: pointerType })
  }
  const colors = { plum: '#9f47e0', blue: selected ? '#33b266' : '#2060e0', orange: '#f88018', red: '#da3030' }
  return <div id="board" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', width: 300, height: 120 }}>
    {Object.entries(colors).map(([name, color]) =>
      <button key={name} data-munari-anchor={name} id={name} type="button" aria-label={name}
        style={{ background: color, appearance: 'none', margin: 0, padding: 0, border: 0, touchAction: 'none' }}
        onPointerDown={log} onPointerMove={log} onPointerUp={log} onPointerCancel={log}
        onClick={() => { if (name === 'blue') select(v => !v) }} />)}
  </div>
}

function Fixture() {
  const [manual, setManual] = useState(false)
  sample.manual = enabled => flushSync(() => setManual(enabled))
  const [show, views] = useState(params.has('only'))
  const [inScene, scene] = useState(true)
  const [first, firstView] = useState(true)
  const [target, move] = useState('blue')
  sample.retarget = () => flushSync(() => move('red'))
  sample.views = visible => flushSync(() => views(visible))
  sample.scene = enabled => flushSync(() => scene(enabled))
  sample.remove = () => flushSync(() => firstView(false))
  sample.restore = () => flushSync(() => firstView(true))

  return <SurfaceCanvas id={id} frameloop={manual ? 'manual' : 'demand'} pointerMode="surfaces" style={{ width: 740, height: 480 }}>
    <Surface.Root inScene={inScene}>
      {show && first && <div id="crop" style={{ position: 'absolute', left: 360, top: 16, width: 300, height: 120, overflow: 'hidden' }}>
        <Surface.View id="detail" from={target} style={{ width: 300, borderRadius: 20 }} />
      </div>}
      <div style={{ position: 'absolute', left: 16, top: 16 }}>
        <Surface.HTML drawInScene={!params.has('only')} size={[300, 120]} onPresentationChange={value => { sample.presentation = value }}>
          <Controls />
        </Surface.HTML>
      </div>
      {show && <>
        <Surface.View id="row" from="orange" through="red"
          style={{ position: 'absolute', left: 16, top: 180, width: 600, height: 120 }} />
        <Surface.View id="whole" style={{ position: 'absolute', left: 16, top: 350, width: 150, height: 60 }} />
        <Surface.View id="missing" from="missing" style={{ position: 'absolute', left: 220, top: 350, width: 150, height: 60 }} />
      </>}
    </Surface.Root>
  </SurfaceCanvas>
}

const root = document.getElementById('root')
if (!root) throw new Error('The control fixture needs a root')
createRoot(root).render(<StrictMode><Fixture /></StrictMode>)
