// Edge light loader — a Surface.Mesh's `edgeLight`, whose code loads the first
// time a Surface on a lit canvas has one.
//
// The law: the light belongs to the Surface and not to what the mesh wears,
// so it mounts beside the material slot and works with none. The presenter's
// first draw waits for the code, so a card never lifts dark and lights up
// later. A load that fails draws the card without its light.
//
// Ownership: SurfaceMesh.tsx mounts this in its mesh. FinishRigProvider
// (finishLoader.tsx) gives the canvas's key light, null where nothing is lit.
// The draws are SurfaceEdgeLightMeshes.tsx, handed the hooks and values
// that live in the canvas's own chunk.

import { createContext, use, useCallback, useLayoutEffect } from 'react'
import { useThree } from '@react-three/fiber'

import { lazyModule } from '../../lib/lazyModule'
import { useLazyModule } from '../../lib/useLazyModule'
import type { SurfaceEdgeLight } from './edgeLightLaw'
import type { EdgeLightSources } from './SurfaceEdgeLightMeshes'
import { drawBeforePaint } from '../canvasFrame'
import { releaseWhenUndrawn, useSurfaceCompiled } from './surfaceCompiled'
import { useSurfaceTextureFor } from './surfaceContext'
import type { SurfaceFinish } from './surfaceFinish'
import { SurfaceFrameContext } from './surfaceFrame'
import { useSurfaceHostContext } from './surfaceHostContext'
import type { KeyLight, SurfaceLight } from './surfaceLight'
import type { SurfaceStore } from './surfaceHandleTypes'
import type { SurfaceMeshProps } from './surfaceMeshProps'

const edgeLightCode = lazyModule(() => import('./SurfaceEdgeLightMeshes'), 'the edge light code could not load, so Surfaces draw without their edgeLight.')

export const CanvasKeyLightContext = createContext<SurfaceLight | KeyLight | null>(null)

type EdgeLightProps = Pick<EdgeLightSources, 'edgeLight' | 'slot' | 'body' | 'custom' | 'flat' | 'drawsColor' | 'holdLanding' | 'landing'>

interface MeshEdgeLightProps extends Pick<EdgeLightSources, 'slot' | 'drawsColor' | 'landing'> {
  readonly store: SurfaceStore
  readonly edgeLight: SurfaceEdgeLight | null
  /** What the mesh wears: its own `material` and `geometry`, or the Surface's `finish`. */
  readonly worn: Pick<SurfaceMeshProps, 'material' | 'geometry'>
  readonly finish: SurfaceFinish | null
}

/** The edge light of the Surface.Mesh this mounts in, or nothing when its Surface has none. */
export function MeshEdgeLight({ edgeLight, worn, finish, store, ...mesh }: MeshEdgeLightProps) {
  if (!edgeLight) return null
  const custom = worn.material !== undefined
  return <DeferredEdgeLight {...mesh} holdLanding={store.holdLanding} edgeLight={edgeLight} custom={custom} body={custom ? null : (finish?.color ?? null)} flat={worn.geometry === undefined} />
}

function DeferredEdgeLight(props: EdgeLightProps) {
  const canvasKey = use(CanvasKeyLightContext)
  const frames = use(SurfaceFrameContext)
  const code = useLazyModule(edgeLightCode, canvasKey !== null)
  const capture = useSurfaceTextureFor('edgeLight')
  const invalidate = useThree((state) => state.invalidate)
  const get = useThree((state) => state.get)
  const redraw = useCallback(() => drawBeforePaint(get), [get])
  const host = useSurfaceHostContext()
  const loading = canvasKey !== null && code === null
  const { holdDraw } = props.slot
  useLayoutEffect(() => (loading ? holdDraw() : undefined), [loading, holdDraw])
  if (!canvasKey || !frames || code === null || code === 'unavailable') return null
  return <code.EdgeLight {...props} canvasKey={canvasKey} capture={capture} frames={frames} invalidate={invalidate} redraw={redraw} host={host} release={releaseWhenUndrawn} useCompiled={useSurfaceCompiled} />
}
