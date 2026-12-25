// <Surface.Anchor> — a scene object placed at a named box in the source.
//
// The law: an anchor's children exist only while a COMPLETE anchor set
// stands committed for this geometry: the set of the last drawn paint that
// was not `unmeasured` (surfaceAnchorScope.ts). Nothing renders from a half-collected
// set, which places some hardware where the content is about to be and the
// rest where it is. A paint read under a tilt reads `unmeasured`, so during a
// resize on a tilted Surface the hardware holds still on the last set rather
// than following the drawn pixels. Content that reads `invalid`, such as a key
// named twice, unmounts it, flat or tilted (decisions.md #136).
//
// The scene group that places those children, and the geometry sampling
// that puts it there, live in SurfaceAnchorGroup.tsx so a page that declares an
// anchor loads no three code before a canvas mounts.
//
// Ownership: this component owns its key's subscription. It owns no receipt,
// no paint, no texture, and no transform: SurfaceAnchorGroup places the group.

import { createContext, use, useEffect, useMemo, useState } from 'react'
import { surfaceAnchorSet, type SourceUvRect, type SurfaceAnchorSet } from '@munari/core'
import { useSurfaceAnchorContext, type SurfaceAnchorScope } from './surfaceAnchorScope'
import { useSurfacePart } from './surfaceContext'
import { SceneAnchorGroup } from './surfaceSceneLookup'

export interface SurfaceAnchorProps {
  /** The `data-munari-anchor` value of the element to sit on. */
  name: string
  /** Distance off the Surface along its normal, in local units. */
  offset?: number
  children?: React.ReactNode
}

/** The size and place of an anchored element. */
export interface SurfaceAnchorBox {
  /** The element's CSS size in the capture, in CSS px. */
  readonly cssWidth: number
  readonly cssHeight: number
  /**
   * Where the box sits in the texture. The box's size on the default 1×1
   * plane is `uMax - uMin` by `vMax - vMin`.
   */
  readonly uv: SourceUvRect
}

export const SurfaceAnchorBoxContext = createContext<SurfaceAnchorBox | null>(null)

/**
 * The box of the element this `Surface.Anchor` sits on. Use `cssWidth` and
 * `cssHeight` for a size in CSS px, and `uv` for its share of the texture.
 */
export function useSurfaceAnchorBox(): SurfaceAnchorBox | null {
  return use(SurfaceAnchorBoxContext)
}

function boxOf(scope: SurfaceAnchorScope, name: string): SourceUvRect | null {
  const reading = scope.paint()?.anchors
  const anchors = reading?.status === 'measured' ? reading.boxes : null
  return anchors && Object.hasOwn(anchors, name) ? anchors[name] ?? null : null
}

export function SurfaceAnchor({ name, offset = 0, children }: SurfaceAnchorProps) {
  const scope = useSurfaceAnchorContext('Surface.Anchor')
  useSurfacePart('Surface.Anchor')
  useEffect(() => scope.require(name), [scope, name])

  const [box, setBox] = useState(() => boxOf(scope, name))
  useEffect(() => {
    const read = () => {
      const next = boxOf(scope, name)
      setBox(current => sameRect(current, next) ? current : next)
    }
    read()
    return scope.subscribe(read)
  }, [scope, name])

  if (!box) return null
  return (
    <SceneAnchorGroup offset={offset} rect={box}>
      {children}
    </SceneAnchorGroup>
  )
}

/**
 * Every listed anchor and the painted size, all from one capture, or null while
 * any of them is missing. Use it for one geometry cut around several boxes.
 * While a tilted Surface repaints, the boxes and the size stay those of an
 * earlier capture.
 */
export function useSurfaceAnchorSet<K extends string>(
  names: readonly K[],
): SurfaceAnchorSet<K> | null {
  const scope = useSurfaceAnchorContext('useSurfaceAnchorSet')
  // Keyed by content, not identity: a caller building the list inline hands
  // a new array every render, and requiring on identity would drop and
  // re-declare every key in the set on each one.
  const key = names.join('\u0000')
  // SAFETY: `key` joins `names`, whose entries are all K.
  const keys = useMemo(() => (key === '' ? [] : key.split('\u0000')) as K[], [key])

  useEffect(() => {
    const releases = keys.map((name) => scope.require(name))
    return () => {
      for (const release of releases) release()
    }
  }, [scope, keys])

  const [set, setSet] = useState<SurfaceAnchorSet<K> | null>(null)
  useEffect(() => {
    const read = () => {
      const paint = scope.paint()
      const next = paint ? surfaceAnchorSet(paint, keys) : null
      setSet((current) => (sameSet(current, next) ? current : next))
    }
    read()
    return scope.subscribe(read)
  }, [scope, keys])
  return set
}

/** Value equality, so a repaint that moved nothing costs no render. */
function sameSet<K extends string>(
  a: SurfaceAnchorSet<K> | null,
  b: SurfaceAnchorSet<K> | null,
): boolean {
  if (a === b) return true
  if (!a || !b) return false
  if (a.paintedSize[0] !== b.paintedSize[0] || a.paintedSize[1] !== b.paintedSize[1]) return false
  // SAFETY: the keys of a Record<K, …> are K.
  const keys = Object.keys(b.anchors) as K[]
  if (Object.keys(a.anchors).length !== keys.length) return false
  return keys.every((key) => sameRect(a.anchors[key], b.anchors[key]))
}

function sameRect(a: SourceUvRect | null | undefined, b: SourceUvRect | null | undefined): boolean {
  if (a === b) return true
  if (!a || !b) return false
  return a.uMin === b.uMin && a.uMax === b.uMax &&
    a.vMin === b.vMin && a.vMax === b.vMax &&
    a.cssWidth === b.cssWidth && a.cssHeight === b.cssHeight
}
