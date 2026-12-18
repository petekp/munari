// FrameSurface — a caller-owned canvas presented on a scene mesh.
//
// This is the React half of the frame path (decisions.md #24, #25).
// The kernel names pixels (FrameSource: sourceId + generation) and
// judges receipts (presentationReceiptSatisfies); this file and its
// runtime own the only Three objects in the path — one CanvasTexture and
// the mesh that draws it — and turn renderer callbacks into the receipts the kernel
// judges. Publish, upload, draw, and presentation are four different
// events with four different evidence points:
//
//   publish       source.subscribe()   → needsUpdate + invalidate
//   upload        mesh.onBeforeRender  → upload on the drawing renderer
//                                        and label the pixels it took
//   draw          mesh.onAfterRender   → FrameDrawReceipt
//   presentation  onBeforeRender gate  → PresentationReceipt, only for
//                 + host frame tail      a color-writing draw in a frame
//                                        that reached the canvas
//
// The gate exists because Three fires onAfterRender for off-screen
// render targets and colorWrite:false materials too. Those draws move
// pixels, but they cannot have reached the screen, so a transfer that
// released the page on one would flicker (decisions.md #25: drawing is
// not showing). A draw whose render target is null reached the canvas and
// presents directly; inside a <SurfaceCanvas> that is every canvas draw,
// because it renders through DirectRenderPipeline (#72). A draw into a
// render target defers to a declared compositor output that includes it.
// That output must draw to the canvas; without a SurfaceCanvas it cannot present.
// A WebGPURenderer drawing through its default output pass renders every
// frame into an internal target, so outside a SurfaceCanvas it issues no
// presentation receipts (#69). Rejections are counted per transfer and
// warned once, so a mis-wired transfer is diagnosable without a console
// flood.
//
// The runtime (frameSurfaceRuntime.ts) is split from the component so this
// ordering is testable without mocking a renderer. The component's job is lifecycle: build
// the replacement runtime before releasing the current one, swap in
// the layout phase so no renderer frame lands between the two, and
// never let a disposed runtime's mesh report into the new source's
// callbacks.

import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react'
import * as THREE from 'three'
import { useThree, type ThreeElements } from '@react-three/fiber'
import {
  presentationReceiptSatisfies,
  presentationRoute,
  type FrameSource,
  type PresentationReceipt,
  type PresentationRequirement,
} from '@munari/core'
import { SurfaceContext, type SurfaceContextValue } from './SurfaceContext'
import { surfaceStoreOf, type SurfaceHandle } from './surface/surfaceHandle'
import { useSurfaceHostContext } from './surface/surfaceHostContext'
import { surfaceTextureLimit } from './surface/SurfaceCanvas'
import { rendererOriginCheck } from './canvasOrigin'
import { beginSurfacePass, drawnByOverride, type SurfaceObservedPass } from './surface/surfacePass'
import { useSurfaceCompiled } from './surface/surfaceCompile'
import { isStandInMaterial as drawnByStandIn } from './surface/surfaceCompileStandIn'
import { useLatest } from './useLatest'
import { drawBeforePaint } from './canvasFrame'
import { hearingGatedRaycast } from './hearingGatedRaycast'
import { isDevelopmentRuntime } from '../lib/developmentRuntime'
import { createFrameSurfaceRuntime, type FrameDrawReceipt, type FrameSurfaceRuntime } from './frameSurfaceRuntime'

export type { FrameDrawReceipt } from './frameSurfaceRuntime'

export interface FrameSurfaceProps
  extends Omit<
    ThreeElements['mesh'],
    'children' | 'material' | 'onAfterRender' | 'onBeforeRender' | 'ref'
  > {
  /** Use Surface for retained HTML; FrameSurface accepts caller-owned frames. */
  html?: never
  frame: FrameSource
  /**
   * The handoff this mesh participates in, when it represents a Surface.
   * While the page copy is the presented one the
   * mesh declines every ray — input follows the eye (decisions.md #33) —
   * exactly as `<Surface.Mesh>` does. An authored `raycast` prop wins.
   */
  surface?: SurfaceHandle
  children: React.ReactNode
  onFrameDrawn?: (receipt: FrameDrawReceipt) => void
  /** Optional proof requested by a presentation-authority transfer. */
  presentation?: PresentationRequirement
  /** Fires only after an eligible output draw satisfies `presentation`. */
  onPresented?: (receipt: PresentationReceipt) => void
  mirrorU?: boolean
  side?: THREE.Side
  /** Used only by `material="standard"`. */
  roughness?: number
  /** Used only by `material="standard"`. */
  metalness?: number
  /**
   * Honor source alpha with a built-in material. The material multiplies its
   * straight-alpha color by alpha and blends premultiplied. Any premultiplied
   * frame source must use `material="none"`, even when this is false: its RGB
   * is already weighted by alpha. Mask the full vec4, set
   * `premultipliedAlpha: true`, and return the color through
   * `premultipliedOutput` (decisions.md #72).
   */
  transparent?: boolean
  /**
   * `unlit` (default) preserves source color and bypasses tone mapping.
   * `standard` deliberately applies scene lighting. `none` lets children
   * supply a custom material through `/advanced`'s `useFrameTexture()`;
   * that material must sample the texture, because receipts follow the
   * upload before each draw, not what the material reads (decisions.md #24).
   */
  material?: 'unlit' | 'standard' | 'none'
}

let nextSurfaceEpoch = 0

const warnRejectedPresentation = (message: string) => {
  if (isDevelopmentRuntime()) console.warn(message)
}

export function assertFrameMaterialSupported(
  source: FrameSource,
  material: 'unlit' | 'standard' | 'none',
): void {
  if (material === 'none' || !source.format.premultiplyAlpha) return
  throw new Error(
    'munari: premultiplied frames require material="none"; mask the full vec4, set premultipliedAlpha: true, and return premultipliedOutput(color)',
  )
}

/**
 * A caller-owned canvas as a Surface material source.
 *
 * Exported from `/advanced`, separately from the retained-HTML Surface API.
 * This implementation owns only the Three texture. It never reparents or disposes the source canvas,
 * and it exposes frame receipts rather than renderer hooks.
 */
export function FrameSurface({
  frame,
  surface,
  raycast,
  children,
  onFrameDrawn,
  presentation,
  onPresented,
  mirrorU = false,
  side = THREE.FrontSide,
  roughness = 0.35,
  metalness = 0.05,
  transparent = false,
  material = 'unlit',
  visible = true,
  ...meshProps
}: FrameSurfaceProps) {
  const invalidate = useThree((state) => state.invalidate)
  const get = useThree((state) => state.get)
  const renderer = useThree((state) => state.gl)
  const runtimeRef = useRef<FrameSurfaceRuntime | null>(null)
  const [runtime, setRuntime] = useState<FrameSurfaceRuntime | null>(null)
  const frameRef = useLatest(frame)
  const onFrameDrawnRef = useLatest(onFrameDrawn)
  const presentationRef = useLatest(presentation)
  const onPresentedRef = useLatest(onPresented)
  const warnedTransferRef = useRef<number | null>(null)
  const warnedHearingRef = useRef(false)
  const [mesh, setMesh] = useState<THREE.Mesh | null>(null)
  // Only a crossing has another presenter that keeps showing the content
  // while the pipelines build. Without one, a hidden mesh leaves a blank frame,
  // so it draws as three builds them.
  const compiled = useSurfaceCompiled(mesh, presentation !== undefined)

  // A presentation requirement is the one moment this component KNOWS it is
  // a Surface handoff. With neither `surface` nor an authored `raycast`, the
  // mesh will hear the pointer in every phase — the misroute decisions.md
  // #33 exists to forbid — and nothing else in the system can notice.
  useLayoutEffect(() => {
    if (!presentation || surface || raycast !== undefined || warnedHearingRef.current) return
    warnedHearingRef.current = true
    if (isDevelopmentRuntime()) {
      console.warn(
        'munari: this FrameSurface is crossing (it received a presentation ' +
          'requirement) but its raycast is ungated, so it hears the pointer ' +
          'even while the page copy is the presented one. Pass surface={handle} ' +
          'to follow input-follows-the-eye, or an explicit raycast to own it.',
      )
    }
  }, [presentation, surface, raycast])

  // Build the replacement before releasing the current runtime, then flush
  // the state swap in the layout phase. No renderer frame can land between
  // those steps, and custom geometry/material children keep their identity.
  useLayoutEffect(() => {
    const next = createFrameSurfaceRuntime(
      frame,
      ++nextSurfaceEpoch,
      mirrorU,
      invalidate,
      surfaceTextureLimit(renderer),
      rendererOriginCheck(renderer),
    )
    const previous = runtimeRef.current
    runtimeRef.current = next
    setRuntime(next)
    previous?.dispose()
  }, [frame, mirrorU, invalidate, renderer])

  // A separate lifetime cleanup lets dependency changes perform the atomic
  // create → swap → release sequence above. It also survives StrictMode's
  // setup/cleanup rehearsal: the layout effect simply builds a fresh runtime.
  useLayoutEffect(() => {
    return () => {
      const current = runtimeRef.current
      runtimeRef.current = null
      current?.dispose()
      // The page may change in this commit: draw before it paints (decisions.md #126).
      drawBeforePaint(get)
    }
  }, [get])

  const context = useMemo<SurfaceContextValue>(
    () => ({ texture: runtime?.texture ?? null }),
    [runtime],
  )

  // The Canvas this mesh draws in, when it is a <SurfaceCanvas>. Null in a
  // plain r3f Canvas, which is the case that keeps the old refusal.
  const host = useSurfaceHostContext()
  const passRef = useRef<SurfaceObservedPass | null>(null)

  const reportRejectedPresentation = useCallback(
    (message: string) => {
      const transferId = presentationRef.current?.transferId
      if (transferId === undefined || warnedTransferRef.current === transferId) return
      warnedTransferRef.current = transferId
      warnRejectedPresentation(message)
    },
    [presentationRef],
  )

  const handleBeforeRender = useCallback<THREE.Object3D['onBeforeRender']>(
    function (this: THREE.Object3D, renderer, scene, _camera, geometry, renderedMaterial) {
      const current = runtimeRef.current
      if (!current || current !== runtime || current.source !== frameRef.current) return
      if (drawnByOverride(scene, renderedMaterial) || drawnByStandIn(renderedMaterial)) return
      current.upload(renderer)
      passRef.current?.finish(renderer)
      passRef.current = beginSurfacePass(renderer, scene, this, geometry, renderedMaterial)
    },
    [runtime, frameRef],
  )

  const handleAfterRender = useCallback<THREE.Object3D['onAfterRender']>((renderer, scene, _camera, _geometry, renderedMaterial) => {
    if (drawnByOverride(scene, renderedMaterial) || drawnByStandIn(renderedMaterial)) return
    const observed = passRef.current
    passRef.current = null
    if (!observed) return
    const evidence = observed.finish(renderer)
    const current = runtimeRef.current
    // Stale meshes never report into a replaced source's callback.
    if (!current || current !== runtime || current.source !== frameRef.current) return
    const route = presentationRoute(evidence, host !== null)
    current.beginPresentationPass(presentationRef.current, route, reportRejectedPresentation)
    if (route === 'empty') return
    const receipt = current.takeDrawReceipt()
    if (receipt) onFrameDrawnRef.current?.(receipt)
    const presentationReceipt = current.takePresentationReceipt(reportRejectedPresentation)
    if (!presentationReceipt) return
    const deliver = () => {
      const requirement = presentationRef.current
      if (runtimeRef.current !== current || current.source !== frameRef.current || !requirement || !presentationReceiptSatisfies(requirement, presentationReceipt)) return
      if (current.deliverPresentation(presentationReceipt)) onPresentedRef.current?.(presentationReceipt)
    }
    if (route === 'tail' && host) {
      const target = renderer.getRenderTarget()
      if (target) host.deferPresentation(target, deliver)
      return
    }
    deliver()
  }, [
    runtime,
    frameRef,
    onFrameDrawnRef,
    onPresentedRef,
    reportRejectedPresentation,
    host,
    presentationRef,
  ])

  assertFrameMaterialSupported(frame, material)

  const store = surface ? surfaceStoreOf(surface) : null
  const gatedRaycast = useMemo(
    () => (store ? hearingGatedRaycast(() => store.canvasHearsPointer()) : undefined),
    [store],
  )
  // An authored raycast wins — `raycast={() => {}}` is the full opt-out —
  // and only absence falls through to the gate.
  const effectiveRaycast = raycast === undefined ? gatedRaycast : raycast

  return (
    <mesh
      {...meshProps}
      {...(effectiveRaycast !== undefined ? { raycast: effectiveRaycast } : {})}
      ref={setMesh}
      visible={runtime !== null && visible && compiled}
      onBeforeRender={handleBeforeRender}
      onAfterRender={handleAfterRender}
    >
      <SurfaceContext value={context}>{children}</SurfaceContext>
      {material === 'unlit' && runtime && (
        <meshBasicMaterial
          map={runtime.texture}
          color="#ffffff"
          side={side}
          transparent={transparent}
          premultipliedAlpha={transparent}
          toneMapped={false}
        />
      )}
      {material === 'standard' && runtime && (
        <meshStandardMaterial
          map={runtime.texture}
          color="#ffffff"
          roughness={roughness}
          metalness={metalness}
          side={side}
          transparent={transparent}
          premultipliedAlpha={transparent}
        />
      )}
    </mesh>
  )
}
