// native-route-cost fixture — twelve plain cards that move every drawn frame
// and ride the native pointer route, `DEPTH` elements below the body.

import type { ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { Surface, SurfaceCanvas, captureEngine, getGpuHostStats, requestGpuFrame } from '@petepetrash/munari/gpu'

const CANVAS_ID = 'native-route-cost'
const CARDS = 12
const DEPTH = 8

const inScene = new Set<number>()
let hardware = false
let offset = 0

const nest = (levels: number, content: ReactNode): ReactNode =>
  levels === 0 ? content : <div style={{ position: 'relative' }}>{nest(levels - 1, content)}</div>

const cards = Array.from({ length: CARDS }, (_, index) => (
  <div key={index} style={{ position: 'absolute', left: 20 + (index % 4) * 190, top: 20 + Math.floor(index / 4) * 150, width: 160 }}>
    <Surface
      inScene
      onFrame={frame => frame.setPose({ ...frame.basePose, x: frame.basePose.x + offset * Math.sin(index + 1) })}
      onPresentationChange={(presentation) => {
        if (presentation === 'scene') inScene.add(index)
        else inScene.delete(index)
      }}
    >
      <div style={{ width: 160, height: 120, background: '#eee', font: '14px sans-serif' }}>
        <h3>Card {index}</h3>
        <button>Press</button>
      </div>
    </Surface>
  </div>
))

const fixture = {
  ready: () => hardware && inScene.size === CARDS && captureEngine().native,
  riding: () => Array.from(document.querySelectorAll<HTMLElement>('*')).filter(element => element.style.transform.startsWith('matrix3d')).length,
  drawn: () => getGpuHostStats(CANVAS_ID).renderCount,
  move: (x: number) => {
    offset = x
    requestGpuFrame(CANVAS_ID)
  },
}
Object.assign(window, { nativeRouteCost: fixture })

const root = document.getElementById('root')
if (!root) throw new Error('native-route-cost: the page has no #root')
createRoot(root).render(nest(DEPTH, (
  <SurfaceCanvas id={CANVAS_ID} style={{ width: 800, height: 500 }} onReady={(renderer) => { hardware = !renderer.isFallbackAdapter }}>
    {cards}
  </SurfaceCanvas>
)))
