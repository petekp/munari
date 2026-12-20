// Stress mapping law — the screen-to-plane law reads and the marker placement.
//
// Owns the inverse, carry and scale checks on one viewport, for either binding, and the
// markers aimed at screen points through those laws.

import {
  carryToPlane, planeScale, planeToScreen, screenToPlane, texelDemand,
  type CanvasViewport,
} from '@petepetrash/munari'
import {
  carryToPlane as gpuCarryToPlane, planeScale as gpuPlaneScale, planeToScreen as gpuPlaneToScreen,
  screenToPlane as gpuScreenToPlane, texelDemand as gpuTexelDemand,
} from '@petepetrash/munari/gpu'
import { MAP_EPSILON, raisedPlane, WORLD_MARKERS, type Marker } from './stressMappingBase'

export interface Laws {
  readonly viewport: CameraViewportLike
  readonly screenToPlane: typeof screenToPlane
  readonly planeToScreen: typeof planeToScreen
  readonly carryToPlane: typeof carryToPlane
  readonly planeScale: typeof planeScale
  readonly texelDemand: typeof texelDemand
}

export type CameraViewportLike = CanvasViewport

export const POINT_FRACTIONS = [[0.5, 0.5], [0.12, 0.2], [0.85, 0.8], [0.3, 0.9]] as const

export function clientPoints(viewport: CanvasViewport): { x: number; y: number }[] {
  return POINT_FRACTIONS.map(([fx, fy]) => ({ x: viewport.left + viewport.width * fx + 0.37, y: viewport.top + viewport.height * fy + 0.21 }))
}

export interface LawFaults {
  readonly inverse: string[]
  readonly carry: string[]
}

/** The faults of the inverse and carry laws on one viewport. */
export function lawFaults(laws: Laws, label: string): LawFaults {
  const { viewport } = laws
  const inverse: string[] = []
  const carry: string[] = []
  const world = { x: 0, y: 0, z: 0, set(x: number, y: number, z: number) { this.x = x; this.y = y; this.z = z } }
  for (const z of [0, raisedPlane(viewport.cameraZ), -raisedPlane(viewport.cameraZ)]) {
    for (const point of clientPoints(viewport)) {
      laws.screenToPlane(point.x, point.y, viewport, z, world)
      const back = laws.planeToScreen(world, viewport)
      if (Math.abs(back.x - point.x) > MAP_EPSILON * 100 || Math.abs(back.y - point.y) > MAP_EPSILON * 100) {
        inverse.push(`${label} z ${z}: (${point.x.toFixed(2)}, ${point.y.toFixed(2)}) came back as (${back.x.toFixed(4)}, ${back.y.toFixed(4)})`)
      }
      const start = laws.planeToScreen({ x: world.x, y: world.y, z }, viewport)
      const carried = { x: world.x, y: world.y, z, set(x: number, y: number, zz: number) { this.x = x; this.y = y; this.z = zz } }
      laws.carryToPlane(carried, viewport.cameraZ, 0)
      const end = laws.planeToScreen(carried, viewport)
      if (Math.abs(start.x - end.x) > MAP_EPSILON * 100 || Math.abs(start.y - end.y) > MAP_EPSILON * 100) {
        carry.push(`${label} z ${z}: carried to z 0 moved (${start.x.toFixed(3)}, ${start.y.toFixed(3)}) to (${end.x.toFixed(3)}, ${end.y.toFixed(3)})`)
      }
      const scale = laws.planeScale(viewport.cameraZ, z)
      const demand = laws.texelDemand(viewport.dpr, viewport.cameraZ, z)
      const expected = viewport.dpr * viewport.cameraZ / (viewport.cameraZ - z)
      if (Math.abs(scale - viewport.cameraZ / (viewport.cameraZ - z)) > MAP_EPSILON || Math.abs(demand - expected) > MAP_EPSILON) {
        carry.push(`${label} z ${z}: planeScale ${scale} texelDemand ${demand} against ${expected}`)
      }
    }
  }
  return { inverse, carry }
}

export interface Aim {
  readonly x: number
  readonly y: number
  readonly marker: Marker
}

export interface PlacedMarkers {
  readonly markers: Marker[]
  readonly aims: Aim[]
}

export function markersFor(viewport: CanvasViewport, laws: Pick<Laws, 'screenToPlane' | 'planeToScreen'>): PlacedMarkers {
  const aims: Aim[] = []
  const markers: Marker[] = []
  const colors = ['red', 'green', 'blue'] as const
  const points = clientPoints(viewport)
  const world = { x: 0, y: 0, z: 0, set(x: number, y: number, z: number) { this.x = x; this.y = y; this.z = z } }
  const planes = [{ z: 0, points: points.slice(0, 2) }, { z: raisedPlane(viewport.cameraZ), points: points.slice(2, 4) }]
  planes.forEach(({ z, points: planePoints }, planeIndex) => {
    planePoints.forEach((point, index) => {
      laws.screenToPlane(point.x, point.y, viewport, z, world)
      const marker: Marker = { x: world.x, y: world.y, z, color: colors[(index + planeIndex) % 3] ?? 'red' }
      markers.push(marker)
      aims.push({ x: point.x, y: point.y, marker })
    })
  })
  WORLD_MARKERS.forEach(({ x, y, raised, color }) => {
    const marker: Marker = { x, y, z: raised ? raisedPlane(viewport.cameraZ) : 0, color }
    const aim = laws.planeToScreen(marker, viewport)
    markers.push(marker)
    aims.push({ x: aim.x, y: aim.y, marker })
  })
  return { markers, aims }
}

export const rootLaws = (viewport: CanvasViewport): Laws => ({ viewport, screenToPlane, planeToScreen, carryToPlane, planeScale, texelDemand })
export const gpuLaws = (viewport: CanvasViewport): Laws => ({
  viewport, screenToPlane: gpuScreenToPlane, planeToScreen: gpuPlaneToScreen, carryToPlane: gpuCarryToPlane, planeScale: gpuPlaneScale, texelDemand: gpuTexelDemand,
})
