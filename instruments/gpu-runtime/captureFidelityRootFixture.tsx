// Capture fidelity root fixture — the same form as the /gpu fixture, held by
// the root binding's Surface in its own SurfaceCanvas, so the check scores
// both bindings with one rule.
//
// `captureFidelityCheck.mjs` serves this page in `gate:gpu` and scores it.

import { useEffect, useState, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { useFrame, useThree, type RootState } from '@react-three/fiber'
import { Surface, SurfaceCanvas, useSurfaceHandle, useSurfaceStatus } from '@petepetrash/munari'
import { paintStats } from '@petepetrash/munari/advanced'
import { enableSnapdomCapture } from '@petepetrash/munari/snapdom'
import '@petepetrash/munari/style.css'
import { FidelityForm, fidelityCss } from './captureFidelityForm'

const params = new URLSearchParams(location.search)
if (params.get('engine') === 'snapdom') enableSnapdomCapture({ always: true })
const offsetTop = Number(params.get('top') ?? '0')
// An inline slot holds the form as a sized box in a line of text.
const inline = params.get('as') === 'span'
const inlineCss = '.fidelity-line { font: 15px sans-serif; color: #111; } .fidelity-line .fidelity-form { display: inline-block; vertical-align: top; }'
const canvasTop = Number(params.get('canvasTop') ?? '0')
// An ancestor scaled by `transform: scale()` around the whole page, canvas
// included, as an app that shrinks a preview pane does.
const ancestorScale = Number(params.get('ancestorScale') ?? '1')
const ancestorStyle = { transform: `scale(${ancestorScale})`, transformOrigin: '0 0', width: '100vw', height: '100vh' } as const
function Scaled({ children }: { children: ReactNode }) {
  return ancestorScale === 1 ? children : <div style={ancestorStyle}>{children}</div>
}

// The root SurfaceCanvas owns its pointer-events style.
const canvasStyle = canvasTop === 0
  ? { position: 'fixed', inset: 0 } as const
  : { position: 'fixed', left: 0, top: canvasTop, width: '100vw', height: '90vh' } as const
// A demand canvas draws until the copy's density settles and then stops; a
// quarter second with no draw is many frames past the last correction.
const QUIET_MS = 250

// The root binding has no frame stats of its own, so the fixture reads R3F's.
// A root has a frame pending while its loop owes it one. A frame the canvas
// frame tracker holds for the GPU stays owed: R3F skips the held root and
// keeps its count (canvasFrame.ts, decisions.md #116).
let rootState: (() => RootState) | null = null
const framePending = () => {
  const state = rootState?.()
  return state !== undefined && (state.frameloop === 'always' || state.internal.frames > 0)
}

let lastDrawAt = performance.now()
let drawCount = 0
let drawnMs = 0
let transitioning = false
const presentations: string[] = []
const proof = {
  ready: false,
  presentations,
  request(_inScene: boolean) {},
  setNote(lineHeight: string) { document.documentElement.style.setProperty('--note', lineHeight) },
  slot: () => inline ? document.getElementById('form') : document.querySelector('.fidelity-slot'),
  stats: () => ({ renderCount: drawCount, workClaims: transitioning ? 1 : 0, elapsedMs: drawnMs, framePending: framePending() }),
  storeScales: () => paintStats().map((source) => source.scale),
  engines: () => paintStats().map((source) => source.engine),
  settled: () => !transitioning && !framePending() && performance.now() - lastDrawAt > QUIET_MS,
  // Owes the canvas a frame and holds it, as the tracker does for the GPU.
  holdFrame(held: boolean) {
    const state = rootState?.()
    if (!state) throw new Error('The root fixture has no canvas to hold')
    if (held) {
      state.invalidate()
      state.internal.active = false
    } else {
      state.internal.active = true
      state.invalidate()
    }
  },
}
Object.assign(window, { captureFidelityProof: proof })

function DrawClock() {
  const get = useThree((state) => state.get)
  useEffect(() => {
    rootState = get
    return () => { rootState = null }
  }, [get])
  useFrame((_, delta) => {
    lastDrawAt = performance.now()
    drawCount++
    drawnMs += Math.min(delta * 1000, 100)
  })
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
  const html = <Surface.HTML as={inline ? 'span' : 'div'} pageClassName="fidelity-slot"><FidelityForm /></Surface.HTML>
  return (
    <Scaled>
      <style>{fidelityCss + inlineCss}</style>
      <div style={{ paddingTop: 40 + offsetTop, paddingLeft: 40 }}>
        <Surface.Root surface={surface} inScene={inScene}>
          {inline ? <div className="fidelity-line">Text before the form {html} and after it.</div> : html}
        </Surface.Root>
      </div>
      <SurfaceCanvas camera={{ fov: 75 }} frameloop="demand" pointerMode="surfaces" softwareRendering="allow" gl={{ alpha: true }}
        style={canvasStyle} onCreated={(state) => { state.gl.setClearAlpha(0); proof.ready = true }}>
        <DrawClock />
        <Surface.Scene surface={surface}><Surface.Mesh placement="match-dom" /></Surface.Scene>
      </SurfaceCanvas>
    </Scaled>
  )
}

const container = document.getElementById('root')
if (!container) throw new Error('The capture fidelity root fixture needs a #root element')
createRoot(container).render(<CaptureFidelityRootFixture />)
