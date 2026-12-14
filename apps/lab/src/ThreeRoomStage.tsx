// Shared Three.js room canvas for lab scenes that need the 3D WebGPU room —
// lazily loaded by `App.tsx` so `@petepetrash/munari/gpu` pages never fetch Three/R3F.

import { lazy, Suspense, useEffect, type ReactNode } from 'react'
import { useThree } from '@react-three/fiber'
import { Environment, OrbitControls } from '@react-three/drei'
import { ContactShadows } from './lib/ContactShadows'
import { FocusScene, LoadingPending, SurfaceCanvas } from '@petepetrash/munari'
import { SceneLoading } from './components/SceneLoading'
import { useEnvironmentMap } from './lib/environmentMap'
import { readLabQuality } from './lib/labQuality'
import { SurfaceProviderProbe } from './lib/surfaceProvider'

// A scene's code starts once the stage renders, not beside the stage's code as a
// page's does: on a slow first visit that took bandwidth from the stage and
// delayed the reveal by 0.35-0.6 s (instruments/light-opening/roomOpening.mjs).
const Workspace = lazy(() => import('./scenes/workspace/Workspace').then((m) => ({ default: m.Workspace })))
const WorkspaceHud = lazy(() => import('./scenes/workspace/Workspace').then((m) => ({ default: m.WorkspaceHud })))
const Glass = lazy(() => import('./scenes/glass/Glass').then((m) => ({ default: m.Glass })))
const GlassTweakPanel = lazy(() => import('./scenes/glass/GlassTweaks').then((m) => ({ default: m.GlassTweakPanel })))
const Explode = lazy(() => import('./scenes/explode/Explode').then((m) => ({ default: m.Explode })))
const ExplodeHud = lazy(() => import('./scenes/explode/Explode').then((m) => ({ default: m.ExplodeHud })))

function KeepDomFocus() {
  const gl = useThree((s) => s.gl)
  useEffect(() => {
    const el = gl.domElement
    const noSteal = (e: MouseEvent) => e.preventDefault()
    el.addEventListener('mousedown', noSteal)
    return () => el.removeEventListener('mousedown', noSteal)
  }, [gl])
  return null
}

// Only Workspace draws lit materials; Glass and Explode draw unlit ones, so
// they neither fetch the map nor wait for it.
function RoomLighting() {
  const environment = useEnvironmentMap()
  return <Environment map={environment} />
}

function Room({ scene }: { readonly scene: string }) {
  return (
    <>
      {scene === 'glass' && <Glass />}
      {scene === 'explode' && <Explode />}
      {scene === 'workspace' && (
        <>
          <RoomLighting />
          <Workspace />
        </>
      )}
      {scene !== 'explode' && scene !== 'glass' && (
        <ContactShadows position={[0, -0.15, 0]} opacity={0.5} blur={2.2} scale={20} />
      )}
      {scene !== 'glass' && (
        <OrbitControls
          makeDefault
          enableDamping
          target={[0, 1.4, 0]}
          maxPolarAngle={Math.PI / 2.05}
          minDistance={3}
          maxDistance={16}
        />
      )}
    </>
  )
}

function SceneHud({ scene }: { readonly scene: string }) {
  if (scene === 'workspace') return <WorkspaceHud />
  if (scene === 'explode') return <ExplodeHud />
  if (scene === 'glass') return <GlassTweakPanel />
  return null
}

export interface ThreeRoomStageProps {
  readonly scene: string
  readonly demand: boolean
  readonly showChrome: boolean
  readonly notice: ReactNode
}

export function ThreeRoomStage({ scene, demand, showChrome, notice }: ThreeRoomStageProps) {
  // Glass rests its ambient motion and asks for the frames it needs; Workspace
  // and Explode have not been converted to demand.
  const drawsOnDemand = demand || scene === 'glass'
  return (
    <SceneLoading>
      <div className="app">
        <SurfaceProviderProbe value="lab">
          <SurfaceCanvas
            softwareRendering="allow"
            frameloop={drawsOnDemand ? 'demand' : 'always'}
            shadows
            camera={{ position: [0, 2.5, 9], fov: 45 }}
            dpr={[1, 2]}
            quality={readLabQuality()}
            onCreated={(state) => {
              // Dev diagnostics: lets automation inspect the scene graph.
              window.__r3f = state
            }}
          >
            <KeepDomFocus />
            <FocusScene>
              <Suspense fallback={<LoadingPending label="room" />}>
                <Room scene={scene} />
              </Suspense>
            </FocusScene>
          </SurfaceCanvas>
        </SurfaceProviderProbe>
        {notice}
        {showChrome && (
          <Suspense fallback={null}>
            <SceneHud scene={scene} />
          </Suspense>
        )}
      </div>
    </SceneLoading>
  )
}
