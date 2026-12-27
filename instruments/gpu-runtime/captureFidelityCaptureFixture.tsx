// Capture fidelity capture fixture — the same form held by a capture that no
// presenter asks a density of: `CaptureContent` with `kind=content`, and
// `useElementCapture` on the page form with `kind=element`. With `kind=lag`,
// a live `useElementCapture` of the lag grid, drawn by a root canvas, whose
// status and frame `copyLagCheck.mjs` reads while the grid changes on every frame.
//
// `deviceScaleCheck.mjs` serves this page in `gate:gpu` and reads the store
// of the canvas each capture draws into.

import { useEffect, useLayoutEffect, useRef } from 'react'
import { createRoot } from 'react-dom/client'
import { useFrame } from '@react-three/fiber'
import type { Mesh } from 'three'
import { MeshBasicNodeMaterial, type Node } from 'three/webgpu'
import { texture, uv } from 'three/tsl'
import {
  CaptureContent, SurfaceCanvas, encodedOutput, useCaptureFrame, useCaptureHandle, useCaptureStatus, useElementCapture,
  type CaptureHandle, type CaptureStatus,
} from '@petepetrash/munari'
import { inspectCapture } from '@petepetrash/munari/advanced'
import { enableSnapdomCapture } from '@petepetrash/munari/snapdom'
import '@petepetrash/munari/style.css'
import { FidelityForm, fidelityCss } from './captureFidelityForm'
import { churnEveryFrame, LagGrid, recolorOnce, recordCopyBehind, type CopyBehindChange } from './copyLagGrid'

const params = new URLSearchParams(location.search)
const kind = params.get('kind')
if (params.get('engine') === 'snapdom') enableSnapdomCapture({ always: true })
// The form's box with the whole-pixel note line `deviceScaleCheck.mjs` sets.
const FORM_SIZE = [320, 111] as const

interface LagProof {
  status: CaptureStatus | null
  readonly behindChanges: CopyBehindChange[]
  drawnRevision: number
  stopChurn: () => void
  churn(on: boolean): void
  changeOnce(): void
  copyBuilds(): string
}

const behindChanges: CopyBehindChange[] = []
const lagProof: LagProof = {
  status: null,
  behindChanges,
  /** The revision of the frame the canvas last drew. */
  drawnRevision: 0,
  stopChurn: () => {},
  churn(on: boolean) {
    lagProof.stopChurn()
    lagProof.stopChurn = on ? churnEveryFrame('lag') : () => {}
  },
  changeOnce: () => recolorOnce('lag'),
  copyBuilds: () => Array.from(document.querySelectorAll('[data-api-snapshot$="-0"]'), node => node.getAttribute('data-api-snapshot')).join(' '),
}

function ContentCapture() {
  const capture = useCaptureHandle()
  return <CaptureContent capture={capture} size={FORM_SIZE}><FidelityForm /></CaptureContent>
}

function ElementCapture() {
  const capture = useElementCapture()
  return <div ref={capture.ref} style={{ width: FORM_SIZE[0] }}><FidelityForm /></div>
}

function LagReader({ capture }: { readonly capture: CaptureHandle }) {
  const frames = useCaptureFrame(capture)
  const mesh = useRef<Mesh>(null)
  const sampled = useRef<{ node: ReturnType<typeof texture>; material: MeshBasicNodeMaterial } | null>(null)
  useFrame(() => {
    const frame = frames.get()
    const target = mesh.current
    if (!target) return
    target.visible = Boolean(frame)
    if (!frame) return
    lagProof.drawnRevision = frame.revision
    if (sampled.current) {
      sampled.current.node.value = frame.texture
      return
    }
    const node = texture(frame.texture)
    const material = new MeshBasicNodeMaterial({ premultipliedAlpha: true })
    // SAFETY: a texture sample is a vec4; Three's types return a bare Node.
    material.outputNode = encodedOutput(node.sample(uv()) as Node<'vec4'>)
    sampled.current = { node, material }
    target.material = material
  })
  useEffect(() => () => sampled.current?.material.dispose(), [])
  return <mesh ref={mesh} visible={false}><planeGeometry args={[2, 2]} /></mesh>
}

function LagCapture() {
  const capture = useElementCapture({ live: true })
  const status = useCaptureStatus(capture)
  useLayoutEffect(() => {
    lagProof.status = status
    recordCopyBehind(behindChanges, status.copyBehind, () => ({ frameRevision: inspectCapture(capture).frame?.revision ?? null }))
  }, [status, capture])
  return (
    <>
      <div ref={capture.ref} style={{ width: FORM_SIZE[0] }}><LagGrid id="lag" /></div>
      <div id="lag-view" style={{ width: 320, height: 240, marginTop: 20 }}>
        <SurfaceCanvas id="lag-canvas" frameloop="demand" softwareRendering="allow" camera={{ position: [0, 0, 1], fov: 75 }}>
          <LagReader capture={capture} />
        </SurfaceCanvas>
      </div>
    </>
  )
}

Object.assign(window, {
  captureFidelityProof: { ready: true, slot: () => document.getElementById('form') },
  copyLagProof: lagProof,
})

const container = document.getElementById('root')
if (!container) throw new Error('The capture fidelity capture fixture needs a #root element')
createRoot(container).render(
  <>
    <style>{fidelityCss}</style>
    <div style={{ padding: 40 }}>{kind === 'lag' ? <LagCapture /> : kind === 'element' ? <ElementCapture /> : <ContentCapture />}</div>
  </>,
)
