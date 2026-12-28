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

// Restated, not inherited: R3F wraps its mesh props in `Readonly<…>`, which
// removes a function's call signature, and the relay has to call the handler.
/** A pointer event handler on `Surface.Mesh`. */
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
  // press on a Surface, so r3f never sees one. Use onPointerUp. Under
  // pointerMode="scene" r3f does, and the mesh stops it there, so nothing
  // behind the Surface is clicked. A control on the Surface hears onClick.
  // onDoubleClick and onContextMenu are not swallowed and still fire.
  onPointerDown?: SurfacePointerHandler
  onPointerUp?: SurfacePointerHandler
  onPointerCancel?: SurfacePointerHandler
  onPointerMove?: SurfacePointerHandler
  onPointerOut?: SurfacePointerHandler
  /** Your own raycast, for custom geometry. `pointerEvents` still filters its hits. */
  raycast?: THREE.Object3D['raycast']
  /** The handle of the Surface to draw, when this mesh is outside that `<Surface>`. */
  surface?: SurfaceHandle
  /** Which part to draw, for a Surface with several. */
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
   * solid mesh that writes depth. A `material` of your own sets `transparent`
   * and `depthWrite` itself.
   */
  alpha?: 'opaque' | 'source'
  pointerEvents?: SurfacePointerEvents
  /**
   * How pointer input reaches the content. `'auto'` (default) lets the browser
   * hit-test the real element while the mesh is a flat quad (decisions.md #39).
   * Otherwise Munari finds the point on the mesh and sends the event to the
   * content, as `'relay'` always does. This mesh's `onPointer*` props fire only
   * for the second, so a Surface that needs them passes `'relay'`.
   */
  pointerRoute?: PointerRouteRequest
  ref?: React.Ref<THREE.Mesh>
}

export type SurfaceMeshProps = SurfaceMeshBaseProps & (
  | { presentation?: 'auto'; sampledParts?: readonly SurfacePartId[] }
  | { presentation: 'manual'; sampledParts?: never }
)
