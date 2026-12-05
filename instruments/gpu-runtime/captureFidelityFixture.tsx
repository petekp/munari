// Capture fidelity fixture — a /gpu Surface holding a small form whose field
// has a focus ring, at a height and an offset the URL sets, so a check can
// compare the scene's copy with the page's pixel for pixel.
//
// `captureFidelityCheck.mjs` serves this page in `gate:gpu` and scores it.

import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { getGpuHostStats, Surface, SurfaceCanvas, type SurfacePresentation } from '@petepetrash/munari/gpu'
import { enableSnapdomCapture } from '@petepetrash/munari/snapdom'

const id = 'capture-fidelity'
const params = new URLSearchParams(location.search)
if (params.get('engine') === 'snapdom') enableSnapdomCapture({ always: true })
const noteLineHeight = params.get('note') ?? 'normal'
const offsetTop = Number(params.get('top') ?? '0')
const offsetLeft = Number(params.get('left') ?? '0')
const ringSelector = params.get('ring') ?? 'input:is(:focus-visible, [data-focus-visible])'
const pixelSnap = params.get('snap') === '1'
const canvasTop = Number(params.get('canvasTop') ?? '0')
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
  stats: () => getGpuHostStats(id),
}
Object.assign(window, { captureFidelityProof: proof })

const css = `
  .fidelity-form { width: 320px; padding: 14px 16px; box-sizing: border-box; background: #fff; color: #111; border: 1px solid #d4d4d4; font: 15px sans-serif; }
  .fidelity-form label { display: block; margin-bottom: 6px; }
  .fidelity-form input { display: block; width: 100%; box-sizing: border-box; height: 32px; padding: 0 8px; border: 1px solid #8a8a8a; border-radius: 0; font: inherit; background: #fff; color: #111; outline: none; caret-color: transparent; }
  .fidelity-form p { margin: 8px 0 0; font-size: 13px; line-height: var(--note, ${noteLineHeight}); color: #444; }
  ${ringSelector} { outline: 2px solid #000; outline-offset: 1px; }
`

function CaptureFidelityFixture() {
  const [inScene, request] = useState(false)
  proof.request = request
  return (
    <>
      <style>{css}</style>
      <div style={{ paddingTop: 40 + offsetTop, paddingLeft: 40 + offsetLeft }}>
        <Surface canvasId={id} inScene={inScene} pixelSnap={pixelSnap} onPresentationChange={(presentation) => proof.presentations.push(presentation)}>
          <div className="fidelity-form" id="form">
            <label htmlFor="email">Email address</label>
            <input id="email" type="email" autoComplete="off" defaultValue="" />
            <p>We send one letter a month, and nothing else.</p>
          </div>
        </Surface>
      </div>
      <SurfaceCanvas id={id} frameloop="demand" pointerMode="surfaces" softwareRendering="allow"
        style={canvasStyle} onReady={() => { proof.ready = true }} />
    </>
  )
}

const container = document.getElementById('root')
if (!container) throw new Error('The capture fidelity fixture needs a #root element')
createRoot(container).render(<CaptureFidelityFixture />)
