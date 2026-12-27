// Capture fidelity fixture — a /gpu Surface holding a small form whose field
// has a focus ring, at a height and an offset the URL sets, so a check can
// compare the scene's copy with the page's pixel for pixel.
//
// `captureFidelityCheck.mjs` serves this page in `gate:gpu` and scores it.

import { useState, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { getGpuHostStats, paintStats, Surface, SurfaceCanvas, type SurfacePresentation } from '@petepetrash/munari/gpu'
import { enableSnapdomCapture } from '@petepetrash/munari/snapdom'
import { FidelityForm, fidelityCss } from './captureFidelityForm'

const id = 'capture-fidelity'
const params = new URLSearchParams(location.search)
if (params.get('engine') === 'snapdom') enableSnapdomCapture({ always: true })
const offsetTop = Number(params.get('top') ?? '0')
const offsetLeft = Number(params.get('left') ?? '0')
const pixelSnap = params.get('snap') === '1'
const canvasTop = Number(params.get('canvasTop') ?? '0')
// An ancestor scaled by `transform: scale()` around the whole page, canvas
// included, as an app that shrinks a preview pane does. The fixed canvas
// fills the transformed ancestor, so `ancestorHeight` (in vh) or
// `ancestorWidth` (in vw) larger than the viewport turns the canvas's scroll
// window on along that axis.
const ancestorScale = Number(params.get('ancestorScale') ?? '1')
const ancestorHeight = Number(params.get('ancestorHeight') ?? '100')
const ancestorWidth = Number(params.get('ancestorWidth') ?? '100')
const ancestorStyle = { transform: `scale(${ancestorScale})`, transformOrigin: '0 0', width: `${ancestorWidth}vw`, height: `${ancestorHeight}vh` } as const
// The Surface's root must fill with the form for the form's outline to pad
// its store (decisions.md #97), so that case shrinks the column to the form.
// A column as wide as a 500 vw ancestor holds a 2800 px form, whose store
// `clampScale` holds to 4096 texels across, below the density the case
// checks, so a wide ancestor shrinks the column too.
const columnWidth = params.get('ink') === 'outline' || ancestorWidth > 100 ? 'fit-content' : undefined

function Scaled({ children }: { children: ReactNode }) {
  return ancestorScale === 1 ? children : <div style={ancestorStyle}>{children}</div>
}

// A whole-pixel height, so only the canvas's offset is fractional.
const canvasStyle = canvasTop === 0
  ? { position: 'fixed', inset: 0, pointerEvents: 'none' } as const
  : { position: 'fixed', left: 0, top: canvasTop, width: '100vw', height: '90vh', pointerEvents: 'none' } as const

const presentations: SurfacePresentation[] = []
const proof = {
  ready: false,
  presentations,
  request(_inScene: boolean) {},
  setNote(lineHeight: string) { document.documentElement.style.setProperty('--note', lineHeight) },
  slot: () => document.querySelector('[data-gpu-page-slot]'),
  stats: () => getGpuHostStats(id),
  storeScales: () => paintStats().map((source) => source.scale),
  engines: () => paintStats().map((source) => source.engine),
  settled: () => { const stats = getGpuHostStats(id); return stats.workClaims === 0 && !stats.framePending },
}
Object.assign(window, { captureFidelityProof: proof })

function CaptureFidelityFixture() {
  const [inScene, request] = useState(false)
  proof.request = request
  return (
    <Scaled>
      <style>{fidelityCss}</style>
      <div style={{ paddingTop: 40 + offsetTop, paddingLeft: 40 + offsetLeft, width: columnWidth }}>
        <Surface canvasId={id} inScene={inScene} pixelSnap={pixelSnap} onPresentationChange={(presentation) => proof.presentations.push(presentation)}>
          <FidelityForm />
        </Surface>
      </div>
      <SurfaceCanvas id={id} frameloop="demand" pointerMode="surfaces" softwareRendering="allow"
        style={canvasStyle} onReady={() => { proof.ready = true }} />
    </Scaled>
  )
}

const container = document.getElementById('root')
if (!container) throw new Error('The capture fidelity fixture needs a #root element')
createRoot(container).render(<CaptureFidelityFixture />)
