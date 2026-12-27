// Touch release fixture — a relay Surface in the scene beside a page control
// that its canvas covers, on the /gpu entry or the root entry (`?entry=`).
//
// `touchReleaseCheck.mjs` serves this page in `gate:gpu` and taps the Surface,
// then the control.

import { useEffect, useState, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import * as gpu from '@petepetrash/munari/gpu'
import { Surface, SurfaceCanvas, useSurfaceHandle, useSurfaceStatus } from '@petepetrash/munari'
import '@petepetrash/munari/style.css'

const entry = new URLSearchParams(location.search).get('entry') === 'root' ? 'root' : 'gpu'
const counts = { cardDown: 0, controlDown: 0, controlClick: 0 }
const presentations: (string | null)[] = []
const proof = { ready: false, counts, presentations }
Object.assign(window, { touchReleaseProof: proof })

const note = (presentation: string | null) => {
  if (presentations.at(-1) !== presentation) presentations.push(presentation)
}

function Card() {
  return (
    <div id="card" onPointerDown={() => counts.cardDown++}
      style={{ width: 360, height: 160, background: '#fffeef', padding: 16, boxSizing: 'border-box', font: '16px/1.4 sans-serif', color: '#111' }}>
      A Surface the scene draws, with the pointer relayed to it.
    </div>
  )
}

function GpuScene() {
  return (
    <>
      <Placed>
        <gpu.Surface canvasId="touch-release" size={[360, 160]} inScene pointerRoute="relay" onPresentationChange={note}>
          <Card />
        </gpu.Surface>
      </Placed>
      <gpu.SurfaceCanvas id="touch-release" frameloop="demand" pointerMode="surfaces" softwareRendering="allow"
        style={{ position: 'fixed', inset: 0 }} onReady={() => { proof.ready = true }} />
    </>
  )
}

function RootScene() {
  const surface = useSurfaceHandle('touch-release')
  const { presentation, isTransitioning } = useSurfaceStatus(surface)
  useEffect(() => {
    if (!isTransitioning && presentation) note(presentation)
  }, [presentation, isTransitioning])
  const [created, setCreated] = useState(false)
  useEffect(() => { proof.ready = created }, [created])
  return (
    <>
      <Placed>
        <Surface.Root surface={surface} inScene>
          <Surface.HTML><Card /></Surface.HTML>
        </Surface.Root>
      </Placed>
      <SurfaceCanvas camera={{ fov: 75 }} frameloop="demand" pointerMode="surfaces" softwareRendering="allow" gl={{ alpha: true }}
        style={{ position: 'fixed', inset: 0 }} onCreated={(state) => { state.gl.setClearAlpha(0); setCreated(true) }}>
        <Surface.Scene surface={surface}><Surface.Mesh placement="match-dom" pointerRoute="relay" /></Surface.Scene>
      </SurfaceCanvas>
    </>
  )
}

function Placed({ children }: { children: ReactNode }) {
  return <div id="place" style={{ position: 'absolute', left: 48, top: 48, width: 360 }}>{children}</div>
}

function TouchReleaseFixture() {
  return (
    <>
      <button id="control" type="button" style={{ position: 'absolute', left: 480, top: 100, width: 120, height: 48 }}
        onPointerDown={() => counts.controlDown++} onClick={() => counts.controlClick++}>Control</button>
      {entry === 'root' ? <RootScene /> : <GpuScene />}
    </>
  )
}

const container = document.getElementById('root')
if (!container) throw new Error('The touch release fixture needs a #root element')
createRoot(container).render(<TouchReleaseFixture />)
