// Form page — the form board in one Surface, with a button that moves it into 3D.
//
// The 3D content holds a value that rises after the scene takes the form and
// falls before the page gets it back. Checks reverse the request while it moves,
// and a return must wait for it to reach 0.
import { lazy, Suspense, useEffect, useLayoutEffect, useState } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import {
  Surface,
  SurfaceCanvas,
  useSurfaceHandle,
  useSurfaceMotion,
  useSurfaceStatus,
} from '@petepetrash/munari'
import { FormBoard } from './FormBoard'
import { record } from './formPageRecord'

// 14/s reaches 99% in 330 ms, about 20 frames at 60 Hz, so a check can act partway.
const RISE_DAMPING = 14
const SCENE_DELAY_MS = 1500

function Rise() {
  const status = useSurfaceStatus()
  const motion = useSurfaceMotion(({ dtMs, position, target, scenePresented }) => {
    const goal = scenePresented ? target : 0
    const next = THREE.MathUtils.damp(position, goal, RISE_DAMPING, dtMs / 1000)
    return Math.abs(next - goal) < 0.001 ? goal : next
  })
  useFrame(() => {
    record.frames.push({ t: performance.now(), amount: motion.get(), presented: status.presentation, requested: status.requestedInScene })
    if (record.frames.length > 10_000) record.frames.splice(0, 5_000)
  })
  return null
}

function FormScene() {
  return <Surface.Mesh pointerEvents="geometry"><Rise /></Surface.Mesh>
}

// fixed-wait: the delay is what `?delayScene` asks for
const DelayedFormScene = lazy(() => new Promise<{ default: typeof FormScene }>((resolve) => {
  setTimeout(() => {
    record.sceneResolved = true
    resolve({ default: FormScene })
  }, SCENE_DELAY_MS)
}))

export function FormPage({ delayed }: { delayed: boolean }) {
  const surface = useSurfaceHandle('form-board')
  const status = useSurfaceStatus(surface)
  const [inScene, setInScene] = useState(false)
  useLayoutEffect(() => { record.status = status }, [status])
  useEffect(() => { record.request = setInScene }, [])

  return (
    <div className="form-page">
      <SurfaceCanvas
        id="form"
        softwareRendering="allow"
        pointerMode="surfaces"
        style={{ position: 'fixed', inset: 0, zIndex: 30 }}
        dpr={[1, 2]}
        camera={{ position: [0, 0, 5], fov: 38, near: 0.1, far: 20 }}
        onCreated={(state) => { window.__r3f = state }}
      />
      <button type="button" className="form-toggle" disabled={!status.supported} aria-pressed={inScene} onClick={() => setInScene(!inScene)}>
        {inScene ? 'Return to page' : 'Show in 3D'}
      </button>
      <Surface.Root
        surface={surface}
        canvasId="form"
        inScene={inScene}
        onPresentationChange={(presentation) => record.holds.push({ t: performance.now(), presentation, progress: surface.progress.get() })}
      >
        <Surface.HTML><FormBoard /></Surface.HTML>
        <Surface.Scene>
          {delayed ? <Suspense fallback={null}><DelayedFormScene /></Suspense> : <FormScene />}
        </Surface.Scene>
      </Surface.Root>
    </div>
  )
}
