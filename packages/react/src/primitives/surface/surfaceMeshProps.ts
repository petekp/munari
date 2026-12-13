// Surface.Mesh props — the options a `Surface.Mesh` takes.
//
// `SurfaceMesh.tsx` owns what each option does; this module owns their
// types and documentation, and `SurfaceMesh.tsx` re-exports them.

import type * as THREE from 'three'
import type { ThreeElements, ThreeEvent } from '@react-three/fiber'
import type { PointerRouteRequest, SurfacePartId } from '@munari/core'
import type { SurfaceHandle } from './surfaceHandle'
import type { SurfaceResolution } from './surfaceSourceRuntime'

export type SurfaceRadius =
  | 'auto'
  | number
  | readonly [number, number, number, number]

export type SurfacePointerEvents = 'geometry' | 'content' | 'none'

/**
 * The pointer props are restated rather than inherited. R3F wraps its mesh
 * props in `Readonly<…>`, which on a function type yields an object with no
 * call signature — the handler arrives typed but cannot be invoked, and the
 * relay below has to call it after forwarding to the DOM.
 */
type SurfacePointerHandler = (event: ThreeEvent<PointerEvent>) => void

interface SurfaceMeshBaseProps
  extends Omit<
    ThreeElements['mesh'],
    | 'children'
    | 'geometry'
    | 'material'
    | 'raycast'
    | 'ref'
    | 'onBeforeRender'
    | 'onAfterRender'
    | 'onPointerDown'
    | 'onPointerUp'
    | 'onPointerCancel'
    | 'onPointerMove'
    | 'onPointerOut'
    | 'onClick'
  > {
  // No onClick: CanvasPointerGate swallows the browser's click after every
  // press on a Surface, so r3f never sees one. Use onPointerUp.
  // onDoubleClick and onContextMenu are not swallowed and still fire.
  onPointerDown?: SurfacePointerHandler
  onPointerUp?: SurfacePointerHandler
  onPointerCancel?: SurfacePointerHandler
  onPointerMove?: SurfacePointerHandler
  onPointerOut?: SurfacePointerHandler
  /** Scene-specific geometry mapping before Munari applies its hit policy. */
  raycast?: THREE.Object3D['raycast']
  /** Separated wiring: the handle whose source this presents. */
  surface?: SurfaceHandle
  /** Which part of a multi-part Surface. Omitted for a single-source root. */
  part?: SurfacePartId
  placement?: 'match-dom' | 'manual'
  geometry?: React.ReactElement
  /**
   * A material element, or a material instance the caller owns and disposes.
   * Only an element can call `useSurfaceNodes()`; an instance samples the
   * capture through `useSurfaceTextureOf(handle)`.
   */
  material?: React.ReactElement | THREE.Material
  children?: React.ReactNode
  resolution?: SurfaceResolution
  radius?: SurfaceRadius
  /**
   * `'source'` (default) blends the capture's own alpha. `'opaque'` draws a
   * solid slab that writes depth.
   */
  alpha?: 'opaque' | 'source'
  pointerEvents?: SurfacePointerEvents
  /**
   * `'auto'` (default) lets the browser deliver the pointer to the drawn
   * element itself while the presented pose is a flat quad it can hit-test
   * (decisions.md #39): real caret placement, real drag-selection, clicks
   * that pass `isTrusted`. `'relay'` keeps every pointer event synthetic.
   * While the browser owns the pointer this mesh is not a pointer target, so
   * the scene-level `onPointer*` props below do not fire — a Surface that
   * needs them keeps `'relay'`.
   */
  pointerRoute?: PointerRouteRequest
  ref?: React.Ref<THREE.Mesh>
}

export type SurfaceMeshProps = SurfaceMeshBaseProps & (
  | { presentation?: 'auto'; sampledParts?: readonly SurfacePartId[] }
  | { presentation: 'manual'; sampledParts?: never }
)
