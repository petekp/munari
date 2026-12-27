// Page layer cost fixture — N text cards, each a root-binding Surface resting
// on the page beside a SurfaceCanvas, with every slot's layer switchable.
//
// `run.mjs` serves this page and drives it through `window.pageLayerCost`.
// The library puts `will-change: transform` on each page slot
// (decisions.md #89); the "off" arm overrides it with an !important rule, so
// both arms run the same library code.

import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { useState } from 'react'
import { Surface, SurfaceCanvas, useSurfaceHandle } from '@petepetrash/munari'
import '@petepetrash/munari/style.css'

const css = `
  body { margin: 0; background: #f4f4f2; font: 15px/1.45 system-ui, sans-serif; color: #1b1b1b; }
  .plc-grid { display: grid; grid-template-columns: repeat(5, 236px); gap: 16px; padding: 24px; min-height: 4000px; align-content: start; }
  .plc-card { width: 236px; height: 150px; box-sizing: border-box; padding: 12px 14px; background: #fff; border: 1px solid #d8d8d4; border-radius: 8px; overflow: hidden; }
  .plc-card h2 { margin: 0 0 6px; font-size: 16px; }
  .plc-card p { margin: 0; font-size: 13px; color: #444; }
`
const LAYER_OFF = '.plc-slot > [data-munari-page] { will-change: auto !important; }'

const layerOff = document.createElement('style')
layerOff.textContent = LAYER_OFF
layerOff.disabled = true
document.head.append(layerOff)

let setCount: (count: number) => void = () => {}
const proof = {
  ready: false,
  capability: 'drawElementImage' in CanvasRenderingContext2D.prototype,
  /** Mounts `count` cards and returns once React has committed them. */
  mount(count: number) { flushSync(() => setCount(count)) },
  setLayer(on: boolean) { layerOff.disabled = on },
  slots: () => document.querySelectorAll('.plc-slot').length,
}
Object.assign(window, { pageLayerCost: proof })

function Card({ index }: { index: number }) {
  const surface = useSurfaceHandle(`page-layer-cost-${index}`)
  return (
    <Surface.Root surface={surface} inScene={false}>
      <Surface.HTML pageClassName="plc-slot">
        <article className="plc-card">
          <h2>Delivery window {index + 1}</h2>
          <p>Orders placed before noon leave the same day. Larger items ship on a pallet and need a signature at the door.</p>
        </article>
      </Surface.HTML>
    </Surface.Root>
  )
}

function PageLayerCostFixture() {
  const [count, set] = useState(0)
  setCount = set
  return (
    <>
      <style>{css}</style>
      <div className="plc-grid">{Array.from({ length: count }, (_, index) => <Card key={index} index={index} />)}</div>
      <SurfaceCanvas camera={{ fov: 75 }} frameloop="demand" softwareRendering="allow" gl={{ alpha: true }}
        style={{ position: 'fixed', inset: 0 }}
        onCreated={(state) => { state.gl.setClearAlpha(0); proof.ready = true }} />
    </>
  )
}

const container = document.getElementById('root')
if (!container) throw new Error('The page layer cost fixture needs a #root element')
createRoot(container).render(<PageLayerCostFixture />)
