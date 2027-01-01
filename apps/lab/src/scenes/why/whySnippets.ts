// Why Munari JSX snippets — copyable code specimens paired with each walkthrough section.
//
// The law: every snippet uses the published API as `@petepetrash/munari` exports it.
//
// Ownership: imported by `whyData.ts`; rendered inside `CopyBlock` in `Why.tsx`.

export const HANDOFF_SNIPPET = `import { useId, useState, type ReactNode } from 'react'
import { Surface, SurfaceCanvas, useCaptureSupport } from '@petepetrash/munari'

function LitCardHandoff({ children }: { children: ReactNode }) {
  const canvasId = useId()
  const supported = useCaptureSupport()
  const [inScene, setInScene] = useState(false)

  return (
    <section style={{ position: 'relative', minHeight: 320 }}>
      {supported && (
        <SurfaceCanvas
          id={canvasId}
          pointerMode="surfaces"
          frameloop="demand"
          lighting="none"
          gl={{ alpha: true }}
          onCreated={({ gl }) => gl.setClearAlpha(0)}
          style={{ position: 'absolute', inset: 0 }}
        >
          <ambientLight intensity={0.45} />
          <directionalLight position={[-1.5, 2, 3]} intensity={2.6} color="#fff1d6" />
        </SurfaceCanvas>
      )}
      <Surface.Root canvasId={canvasId} inScene={inScene} finish={{ color: null, roughness: 0.32, metalness: 0.05 }}>
        <Surface.HTML>{children}</Surface.HTML>
        <Surface.Scene>
          <Surface.Mesh />
        </Surface.Scene>
      </Surface.Root>
      <button type="button" disabled={!supported} onClick={() => setInScene((v) => !v)}>
        {inScene ? 'Return to flat HTML' : 'Light in 3D'}
      </button>
    </section>
  )
}`

export const CURVED_INPUT_SNIPPET = `import { useEffect, useRef } from 'react'
import { useThree } from '@react-three/fiber'
import type { PlaneGeometry } from 'three'
import { Surface, deformSurfaceGeometry, useCanvasFrame } from '@petepetrash/munari'

// Render inside Surface.Scene. The app supplies the bend in CSS pixels.
function CurvedSheet({ width, height, bend }: {
  width: number, height: number, bend: number
}) {
  const geoRef = useRef<PlaneGeometry>(null)
  const invalidate = useThree(state => state.invalidate)
  useEffect(() => invalidate(), [invalidate, width, height, bend])

  useCanvasFrame(() => {
    const geometry = geoRef.current
    if (!geometry) return
    deformSurfaceGeometry(geometry, [width, height], (x, y) => ({
      x,
      y,
      z: Math.sin((x / width) * Math.PI) * bend,
    }))
  })

  return (
    <group scale={1 / 120}>
      <Surface.Mesh
        placement="manual"
        geometry={<planeGeometry ref={geoRef} args={[width, height, 48, 24]} />}
      />
    </group>
  )
}`

export const ANCHOR_TSL_SNIPPET = `import { useEffect, useMemo } from 'react'
import { MeshBasicNodeMaterial } from 'three/webgpu'
import { uv, vec3, vec4 } from 'three/tsl'
import {
  applyCornerMask, decodeSurfaceColor, premultipliedOutput,
  useSurfaceAnchorBox, useSurfaceNodes,
} from '@petepetrash/munari'

const ignoreRaycast = () => {}

function ButtonBezel() {
  const box = useSurfaceAnchorBox()
  if (!box) return null
  const width = box.uv.uMax - box.uv.uMin
  const height = box.uv.vMax - box.uv.vMin
  const depth = 0.04
  return (
    <mesh position={[0, 0, -depth / 2]} raycast={ignoreRaycast}>
      <boxGeometry args={[width * 1.08, height * 1.16, depth]} />
      <meshStandardMaterial color="#2148bd" roughness={0.35} />
    </mesh>
  )
}

function CoolTintMaterial() {
  const surface = useSurfaceNodes()
  const material = useMemo(() => {
    const m = new MeshBasicNodeMaterial({ transparent: true, premultipliedAlpha: true })
    const sample = decodeSurfaceColor(applyCornerMask(surface.map.sample(uv()), surface.radiusMask()))
    m.outputNode = premultipliedOutput(vec4(sample.rgb.mul(vec3(0.85, 0.95, 1)), sample.a))
    return m
  }, [surface])
  useEffect(() => () => material.dispose(), [material])
  return <primitive object={material} attach="material" />
}`

export const SPATIAL_BOARD_SNIPPET = `import { FocusGroup, FocusScene, SceneSurface, SurfaceCanvas } from '@petepetrash/munari'

export function SpatialBoard() {
  return (
    <SurfaceCanvas frameloop="demand" lighting="none" camera={{ position: [0, 0, 5], fov: 45 }}>
      <ambientLight intensity={0.5} />
      <directionalLight position={[2, 3, 4]} intensity={2} />
      <FocusScene>
        <group position={[-1.2, 0, 0]}>
          <FocusGroup id="metrics">
            <SceneSurface.Root finish={{ color: null, roughness: 0.4 }}>
              <SceneSurface.HTML size={[320, 200]}>
                <div style={{ width: 320, height: 200, padding: 16, background: '#fff' }}>
                  <h3>Latency</h3>
                  <p>Tab to focus this panel. Meshes in front of it hide it.</p>
                </div>
              </SceneSurface.HTML>
              <SceneSurface.Mesh scale={[1.6, 1, 1]} />
            </SceneSurface.Root>
          </FocusGroup>
        </group>
      </FocusScene>
    </SurfaceCanvas>
  )
}`

export const ELEMENT_CAPTURE_SNIPPET = `import type { ComponentType } from 'react'
import { SurfaceCanvas, useElementCapture, type CaptureHandle } from '@petepetrash/munari'

export function PageWithLens({ MagnifyingBand }: {
  MagnifyingBand: ComponentType<{ capture: CaptureHandle }>
}) {
  const capture = useElementCapture()
  return (
    <div style={{ position: 'relative' }}>
      <article ref={capture.ref} style={{ padding: 24 }}>
        <h2>Native article</h2>
        <p>Select this text normally while the 3D glass band magnifies its pixels.</p>
      </article>
      <SurfaceCanvas
        frameloop="demand"
        pointerMode="surfaces"
        gl={{ alpha: true }}
        onCreated={({ gl }) => gl.setClearAlpha(0)}
        style={{ position: 'absolute', inset: 0 }}
      >
        <MagnifyingBand capture={capture} />
      </SurfaceCanvas>
    </div>
  )
}`

export const SNAPDOM_SNIPPET = `import { enableSnapdomCapture } from '@petepetrash/munari/snapdom'

enableSnapdomCapture()`
