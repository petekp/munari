// Capture fidelity root fixture — the same form as the /gpu fixture, held by
// the root binding's Surface in its own SurfaceCanvas, so the check scores
// both bindings with one rule.
//
// `captureFidelityCheck.mjs` serves this page in `gate:gpu` and scores it.

import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { useFrame } from '@react-three/fiber'
import { Surface, SurfaceCanvas, useSurfaceHandle, useSurfaceStatus } from '@petepetrash/munari'
import { enableSnapdomCapture } from '@petepetrash/munari/snapdom'
import { FidelityForm, fidelityCss } from './captureFidelityForm'

const params = new URLSearchParams(location.search)
if (params.get('engine') === 'snapdom') enableSnapdomCapture({ always: true })
const offsetTop = Number(params.get('top') ?? '0')
const canvasTop = Number(params.get('canvasTop') ?? '0')
// The root SurfaceCanvas owns its pointer-events style.
const canvasStyle = canvasTop === 0
  ? { position: 'fixed', inset: 0 } as const
  : { position: 'fixed', left: 0, top: canvasTop, width: '100vw', height: '90vh' } as const
// A demand canvas draws until the copy's density settles and then stops; a
// quarter second with no draw is many frames past the last correction.
const QUIET_MS = 250

let lastDrawAt = performance.now()
let transitioning = false
const presentations: string[] = []
const proof = {
  ready: false,
  presentations,
  request(_inScene: boolean) {},
  slot: () => document.querySelector('.fidelity-slot'),
  settled: () => !transitioning && performance.now() - lastDrawAt > QUIET_MS,
}
Object.assign(window, { captureFidelityProof: proof })

function DrawClock() {
  useFrame(() => { lastDrawAt = performance.now() })
  return null
}

function CaptureFidelityRootFixture() {
  const surface = useSurfaceHandle('capture-fidelity-root')
  const [inScene, request] = useState(false)
  proof.request = request
  const { presentation, isTransitioning } = useSurfaceStatus(surface)
  useEffect(() => {
    transitioning = isTransitioning
    if (!isTransitioning && presentation && proof.presentations.at(-1) !== presentation) proof.presentations.push(presentation)
  }, [presentation, isTransitioning])
  return (
    <>
      <style>{fidelityCss}</style>
      <div style={{ paddingTop: 40 + offsetTop, paddingLeft: 40 }}>
        <Surface.Root surface={surface} inScene={inScene}>
          <Surface.HTML pageClassName="fidelity-slot"><FidelityForm /></Surface.HTML>
        </Surface.Root>
      </div>
      <SurfaceCanvas frameloop="demand" pointerMode="surfaces" softwareRendering="allow" gl={{ alpha: true }}
        style={canvasStyle} onCreated={(state) => { state.gl.setClearAlpha(0); proof.ready = true }}>
        <DrawClock />
        <Surface.Scene surface={surface}><Surface.Mesh placement="match-dom" /></Surface.Scene>
      </SurfaceCanvas>
    </>
  )
}

const container = document.getElementById('root')
if (!container) throw new Error('The capture fidelity root fixture needs a #root element')
createRoot(container).render(<CaptureFidelityRootFixture />)
