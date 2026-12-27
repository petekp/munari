// Pad mesh fixture — one card Surface wearing a custom material or a finish,
// with or without outer ink, that enters the scene when the probe asks.
//
// `run.mjs` serves this page and drives it through `window.padMesh`. With
// `ink=1` the card paints an outline and an outer shadow outside its border
// box, so its capture is padded and the pad mesh draws (decisions.md #97);
// with `ink=0` it paints neither, and nothing else differs.

import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { useLayoutEffect, useMemo, useState } from 'react'
import { useThree } from '@react-three/fiber'
import { MeshBasicNodeMaterial, WebGPURenderer, type Node } from 'three/webgpu'
import { uv } from 'three/tsl'
import { Surface, SurfaceCanvas, applyCornerMask, encodedOutput, useSurfaceNodes } from '@petepetrash/munari'
import { enableSnapdomCapture } from '@petepetrash/munari/snapdom'
import '@petepetrash/munari/style.css'

const query = new URLSearchParams(location.search)
const ink = query.get('ink') !== '0'
const kind = query.get('material') ?? 'custom'
const shift = Number(query.get('shift') ?? '0')
if (query.get('engine') === 'snapdom') enableSnapdomCapture({ always: true })

const css = `
  body { margin: 0; background: #f4f4f4; }
  .pm-card { width: 300px; height: 200px; padding: 16px; box-sizing: border-box; border-radius: 16px; background: #fff; color: #111; font: 15px sans-serif; }
  .pm-ink { box-shadow: 0 12px 24px rgba(0, 0, 0, 0.3); outline: 2px solid #2563eb; outline-offset: 3px; }
`

let setInScene: (inScene: boolean) => void = () => {}
interface Proof {
  enteredAt: number | null
  shownAt: number | null
  renderer: WebGPURenderer | null
  invalidate: () => void
  enter: () => void
}
const proof: Proof = {
  enteredAt: null,
  shownAt: null,
  renderer: null,
  invalidate: () => {},
  enter() {
    proof.enteredAt = performance.now()
    flushSync(() => setInScene(true))
  },
}
Object.assign(window, { padMesh: proof })

function CustomMaterial() {
  const surface = useSurfaceNodes()
  const material = useMemo(() => {
    const created = new MeshBasicNodeMaterial({ transparent: true })
    // SAFETY: a texture sample is a vec4; three's types return a bare Node.
    created.outputNode = encodedOutput(applyCornerMask(surface.map.sample(uv()) as Node<'vec4'>, surface.radiusMask()))
    return created
  }, [surface])
  useLayoutEffect(() => () => material.dispose(), [material])
  return <primitive object={material} attach="material" />
}

function Renderer() {
  const gl = useThree((state) => state.gl)
  const invalidate = useThree((state) => state.invalidate)
  useLayoutEffect(() => {
    if (!(gl instanceof WebGPURenderer)) throw new Error('The pad-mesh fixture needs the WebGPURenderer from SurfaceCanvas')
    proof.renderer = gl
    proof.invalidate = invalidate
  }, [gl, invalidate])
  return null
}

function PadMeshFixture() {
  const [inScene, set] = useState(false)
  setInScene = set
  return (
    <>
      <style>{css}</style>
      <div style={{ padding: 60, paddingLeft: 60 + shift, paddingTop: 60 + shift }}>
        <Surface.Root canvasId="pad-mesh" inScene={inScene} finish={kind === 'finish' ? { roughness: 0.4 } : undefined}
          onPresentationChange={(presented) => { if (presented === 'scene' && proof.shownAt === null) proof.shownAt = performance.now() }}>
          <Surface.HTML>
            <div className={ink ? 'pm-card pm-ink' : 'pm-card'} id="card">
              <b>Card</b>
              <p>One letter a month, and nothing else.</p>
            </div>
          </Surface.HTML>
          <Surface.Mesh material={kind === 'custom' ? <CustomMaterial /> : undefined} />
        </Surface.Root>
      </div>
      <SurfaceCanvas id="pad-mesh" camera={{ fov: 75 }} softwareRendering="allow" gl={{ trackTimestamp: true }} style={{ position: 'fixed', inset: 0 }}>
        <Renderer />
      </SurfaceCanvas>
    </>
  )
}

const container = document.getElementById('root')
if (!container) throw new Error('The pad mesh fixture needs a #root element')
createRoot(container).render(<PadMeshFixture />)
