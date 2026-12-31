// Surface mesh LOD — the raster density one presenter asks its source for.
//
// The law: every presenter of a source proposes on its own and the source
// takes the maximum. A mesh placed over its page box asks for the density
// the box has on screen. Any other mesh compares its projected density with
// the tier ladder every LOD_EVERY frames, and moves once LOD_AGREE looks in
// a row agree. A draw aligned to device pixels has already asked for its
// exact density (surfaceRasterAlignment.ts), and nothing else is proposed.
//
// Ownership: SurfaceMesh.tsx steps this each frame, writes `aligned` as it
// prepares a draw, and withdraws the proposal when its source changes.

import { useCallback, useLayoutEffect, useMemo, useRef } from 'react'
import * as THREE from 'three'
import { clampScale, projectedJacobianDensity, selectLodTier } from '@munari/core'

import { matchedSurfaceDensity } from './surfacePixelDensity'
import type { SurfaceMeshProps } from './surfaceMeshProps'
import { surfaceTierLadder } from './surfaceSourceTexture'
import type { SurfaceSourceRuntime } from './surfaceSourceRuntime'

// LOD evaluations run every Nth frame. Committed presenters use all phase
// slots so a group of panels spreads its projection work across frames.
const LOD_EVERY = 10
const LOD_AGREE = 2
interface SurfaceLodState { tier: number; proposed: number; agree: number; frame: number; source: SurfaceSourceRuntime | null; aligned: boolean; projected: boolean }
let lodKeySeq = 0
let lodPhaseSeq = 0

export function useSurfaceLodPhase() {
  const phase = useRef<number | null>(null)
  useLayoutEffect(() => {
    // Strict Mode can discard a render and replay a committed effect. Only
    // the first committed setup may consume this presenter's phase slot.
    if (phase.current === null) phase.current = lodPhaseSeq++ % LOD_EVERY
  }, [])
  return phase
}

const _mvp = new THREE.Matrix4()
const _boxSize = new THREE.Vector3()
const _boxCenter = new THREE.Vector3()

function computeProjectedDensity(
  mesh: THREE.Mesh,
  camera: THREE.Camera,
  canvas: HTMLCanvasElement,
  width: number,
  height: number,
): number {
  const geom = mesh.geometry
  if (!geom || canvas.width <= 0 || canvas.height <= 0) return 0
  if (!geom.boundingBox) geom.computeBoundingBox()
  const box = geom.boundingBox
  let localWidth = width
  let localHeight = height
  let localCenter: readonly [number, number, number] = [0, 0, 0]
  if (box) {
    box.getSize(_boxSize)
    box.getCenter(_boxCenter)
    if (_boxSize.x > 0) localWidth = _boxSize.x
    if (_boxSize.y > 0) localHeight = _boxSize.y
    localCenter = [_boxCenter.x, _boxCenter.y, _boxCenter.z]
  }
  camera.updateWorldMatrix(true, false)
  mesh.updateWorldMatrix(true, false)
  _mvp.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).multiply(mesh.matrixWorld)
  return projectedJacobianDensity({
    mvp: _mvp.elements,
    viewportWidth: canvas.width,
    viewportHeight: canvas.height,
    widthCss: width,
    heightCss: height,
    localWidth,
    localHeight,
    localCenter,
  }).sigmaMax
}

interface SurfaceLodInputs {
  readonly runtime: SurfaceSourceRuntime | null
  readonly resolution: NonNullable<SurfaceMeshProps['resolution']>
  readonly width: number
  readonly height: number
  readonly camera: THREE.Camera
  readonly canvas: HTMLCanvasElement
  readonly pixelBlock: number
  /** The page box the mesh is placed over; null for a mesh the scene places. */
  readonly page: HTMLElement | null | undefined
}

export function useSurfaceLod() {
  // Each presenter proposes independently; the source takes the maximum.
  const lodKey = useMemo(() => lodKeySeq++, [])
  const lodPhase = useSurfaceLodPhase()
  const lodRef = useRef<SurfaceLodState>({ tier: 0, proposed: 0, agree: 0, frame: 0, source: null, aligned: false, projected: false })

  const stepLod = useCallback((mesh: THREE.Mesh, { runtime, resolution, width, height, camera, canvas, page, pixelBlock }: SurfaceLodInputs) => {
    // Dynamic LOD: compare projected screen density — device px per CSS px
    // — against the current tier every LOD_EVERY-th frame. `proposeTier`
    // re-rasterizes through the normal onpaint path, so the source's upload
    // picks it up like any other content change.
    if (!runtime) return
    if (resolution !== 'auto' && !Array.isArray(resolution)) return
    const lod = lodRef.current
    if (lod.source !== runtime) {
      lod.source = runtime
      lod.projected = false
      lod.tier = runtime.source.scale()
      lod.proposed = lod.tier
      runtime.proposeTier(lodKey, lod.tier)
    }
    // On an oversampled canvas only the projected draw can establish the display grid.
    const awaitingProjection = pixelBlock > 1 && !lod.projected
    if (lod.aligned || awaitingProjection) return
    const pageDensity = resolution === 'auto' && page ? matchedSurfaceDensity([width, height], page.getBoundingClientRect(), canvas.getBoundingClientRect(), [canvas.width, canvas.height]) : 0
    if (pageDensity > 0) {
      const exact = clampScale(pageDensity, width, height)
      // Sub-texel roundoff must not repaint an otherwise unchanged source.
      if (Math.abs(exact - lod.tier) * Math.max(width, height) >= 1) {
        lod.tier = exact
        runtime.proposeTier(lodKey, exact)
      }
      return
    }
    if (lod.frame++ % LOD_EVERY !== lodPhase.current) return
    const density = computeProjectedDensity(mesh, camera, canvas, width, height)
    if (density <= 0) return
    const ladder = surfaceTierLadder(resolution, width, height)
    const proposal = selectLodTier(density, lod.tier, ladder)
    if (proposal === lod.tier) {
      lod.agree = 0
    } else if (proposal === lod.proposed) {
      if (++lod.agree >= LOD_AGREE) {
        lod.tier = proposal
        lod.agree = 0
        runtime.proposeTier(lodKey, proposal)
      }
    } else {
      lod.proposed = proposal
      lod.agree = 1
    }
  }, [lodKey, lodPhase])
  return { lodKey, lodRef, stepLod }
}
