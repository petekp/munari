// Pad draw — whether any presenter of a Surface part draws its capture's pad.
//
// The law: a capture store pads for the root's outer chrome only while some
// presenter of its part draws the pad (decisions.md #97). A presenter draws
// it when it blends on the plane Surface.Mesh builds and cuts no corners:
// the default material by growing over the pad, a custom or finish material
// through the pad mesh (surfaceSlotMaterial.tsx). An opaque or corner-cutting
// plane, a slab and authored geometry draw the box alone. A store padded for them held texels
// no draw read: 792 by 592 where 600 by 400 hold the box (m2, 2026-12-07).
//
// Ownership: each Surface.Mesh declaration states its draw here, keyed by
// its store and part. The source host asks on its runtime's behalf and
// refreshes the pad when a declaration changes.

import { useLayoutEffect } from 'react'
import type { SurfaceChrome, SurfacePartId } from '@munari/core'
import type { SurfaceMeshProps, SurfaceRadius } from './SurfaceMesh'
import type { SurfaceStore } from './surfaceHandleTypes'
import { alphaCoversCard } from '../../lib/cornerCoverage'
import { useLatest } from '../useLatest'

/** What a presenter declares about the material it draws. */
export interface SurfacePadDrawer {
  readonly alpha: 'opaque' | 'source'
  /** The plane Surface.Mesh builds, not authored geometry. */
  readonly flat: boolean
  readonly radius: SurfaceRadius
}

/**
 * Does the presenter cut the corners inside the box? A blended
 * capture whose rounded element nothing above it paints around carries its
 * corners and the ink around them, so a flat plane cuts none. Authored
 * geometry draws no pad, so it cuts the ink off at the corners.
 */
export function cutsCorners({ alpha, flat, radius }: SurfacePadDrawer, radii: readonly number[], chrome: SurfaceChrome | null | undefined): boolean {
  const carried = flat ? chrome?.cornersCarried === true : alphaCoversCard(chrome)
  const keepsCapture = alpha === 'source' && radius === 'auto' && carried
  return !keepsCapture && radii.some((r) => r > 0)
}

export function drawsPad(drawer: SurfacePadDrawer, chrome: SurfaceChrome): boolean {
  const { alpha, flat, radius } = drawer
  if (!flat || alpha !== 'source') return false
  return !cutsCorners(drawer, radius === 'auto' ? chrome.radii : [radius].flat(), chrome)
}

const declared = new Set<{ store: SurfaceStore; part: SurfacePartId; drawer: SurfacePadDrawer; renderOrder: () => number }>()
const listeners = new Set<{ store: SurfaceStore; changed: () => void }>()
const announce = (store: SurfaceStore) => {
  for (const listener of listeners) if (listener.store === store) listener.changed()
}

/**
 * Declares one Surface.Mesh's draw for its part. In a layout effect, so a
 * mesh beside its Surface.HTML declares before a rasterizing engine starts
 * its first capture.
 */
export function useSurfacePadDrawer(store: SurfaceStore, part: SurfacePartId, active: boolean, props: SurfaceMeshProps) {
  const { alpha = 'source', geometry, radius = 'auto' } = props
  const flat = geometry === undefined
  const radiusRef = useLatest(radius)
  const renderOrder = useLatest(props.renderOrder ?? 0)
  const corners = String(radius)
  useLayoutEffect(() => {
    if (!active) return
    const entry = { store, part, drawer: { alpha, flat, radius: radiusRef.current }, renderOrder: () => renderOrder.current }
    declared.add(entry)
    announce(store)
    return () => {
      declared.delete(entry)
      announce(store)
    }
  }, [store, part, active, alpha, flat, corners, radiusRef, renderOrder])
}

/** Does a presenter with this draw draw a pad, given `chrome` as measured? */
export function padMeshDrawn(drawer: SurfacePadDrawer, chrome: SurfaceChrome | null | undefined): boolean {
  return chrome != null && chrome.outset > 0 && drawsPad(drawer, chrome)
}

/** Has any presenter of this part declared how it draws? */
export function partPresented(store: SurfaceStore, part: SurfacePartId): boolean {
  for (const entry of declared) if (entry.store === store && entry.part === part) return true
  return false
}

/** Does a presenter of this part cover a glow drawn under the cards of `glowOrder`? An opaque one covers any, through the depth it writes. */
export function partCovers(store: SurfaceStore, part: SurfacePartId, glowOrder: number): boolean {
  for (const entry of declared) {
    if (entry.store === store && entry.part === part && (entry.drawer.alpha === 'opaque' || entry.renderOrder() >= glowOrder)) return true
  }
  return !partPresented(store, part) && glowOrder <= 0
}

export function partDrawsPad(store: SurfaceStore, part: SurfacePartId, chrome: SurfaceChrome): boolean {
  for (const entry of declared) if (entry.store === store && entry.part === part && drawsPad(entry.drawer, chrome)) return true
  return false
}

export function subscribePadDrawers(store: SurfaceStore, changed: () => void): () => void {
  const listener = { store, changed }
  listeners.add(listener)
  return () => void listeners.delete(listener)
}
