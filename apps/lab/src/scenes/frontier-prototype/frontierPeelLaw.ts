// Isometric cylindrical paper-peel law — pure C1-continuous rolling curl in content px.
//
// Given a card of size [w, h] (origin top-left, +X right, +Y down) and peel progress
// `amount` in [0, 1], points with signed distance d <= 0 from the crease stay flat at z = 0;
// 0 < d <= pi*R wrap around a cylinder of radius R; d > pi*R fold back isometrically at z >= 2R.

import type { SurfaceDeformPoint } from '@petepetrash/munari'
import { cylinderMeshSegments } from '../../lib/meshGap'

export interface PeelParams {
  readonly width: number
  readonly height: number
  /** Normalized peel progress: 0 = flat, 1 = deep peel across card. */
  readonly amount: number
  /** Inward curl normal angle in radians (+X right, +Y down). ~0.68 rad = bottom-right corner. */
  readonly angleRad: number
  /** Rolling cylinder radius in CSS pixels. */
  readonly radiusPx: number
}

export interface PeelCrease {
  readonly nx: number
  readonly ny: number
  readonly lineDist: number
  readonly maxDist: number
}

export function peelCreaseLine(params: PeelParams): PeelCrease {
  const nx = Math.cos(params.angleRad)
  const ny = Math.sin(params.angleRad)
  const maxDist = Math.max(1, params.width * nx + params.height * ny)
  const clamped = Math.max(0, Math.min(1, params.amount))
  const lineDist = maxDist * (1 - clamped * 0.86)
  return { nx, ny, lineDist, maxDist }
}

/** The roll's radius for a card `width` px wide. */
export function peelRadiusPx(width: number): number {
  return Math.max(28, Math.min(44, width * 0.068))
}

/** Segment counts for a card's mesh: the roll at its radius stays within the mesh tolerance (lib/meshGap.ts). */
export function peelMeshSegments(width: number, height: number): [number, number] {
  return cylinderMeshSegments([width, height], peelRadiusPx(width))
}

function writePeelPoint(
  x: number,
  y: number,
  nx: number,
  ny: number,
  lineDist: number,
  r: number,
  piR: number,
  out?: { x: number; y: number; z: number },
): SurfaceDeformPoint {
  const d = x * nx + y * ny - lineDist
  if (d <= 0) {
    if (out) { out.x = x; out.y = y; out.z = 0; return out }
    return { x, y, z: 0 }
  }
  let px: number
  let py: number
  let pz: number
  if (d <= piR) {
    const alpha = d / r
    const shift = r * Math.sin(alpha) - d
    px = x + shift * nx
    py = y + shift * ny
    pz = r * (1 - Math.cos(alpha))
  } else {
    const over = d - piR
    const shift = piR - 2 * d
    px = x + shift * nx
    py = y + shift * ny
    // Gentle 0.04 slope prevents z-fighting where deep folds overlap the curl crest.
    pz = 2 * r + over * 0.04
  }
  if (out) { out.x = px; out.y = py; out.z = pz; return out }
  return { x: px, y: py, z: pz }
}

/** Precomputes crease trigonometry once per sheet with a closure-local reusable point. */
export function createPeelPlace(params: PeelParams): (x: number, y: number) => SurfaceDeformPoint {
  const out = { x: 0, y: 0, z: 0 }
  if (params.amount <= 0.0005) {
    return (x, y) => {
      out.x = x
      out.y = y
      out.z = 0
      return out
    }
  }
  const { nx, ny, lineDist } = peelCreaseLine(params)
  const r = Math.max(12, params.radiusPx)
  const piR = Math.PI * r
  return (x, y) => writePeelPoint(x, y, nx, ny, lineDist, r, piR, out)
}

export function evaluatePeelPoint(
  x: number,
  y: number,
  params: PeelParams,
  out?: { x: number; y: number; z: number },
): SurfaceDeformPoint {
  if (params.amount <= 0.0005) {
    if (out) { out.x = x; out.y = y; out.z = 0; return out }
    return { x, y, z: 0 }
  }
  const { nx, ny, lineDist } = peelCreaseLine(params)
  const r = Math.max(12, params.radiusPx)
  return writePeelPoint(x, y, nx, ny, lineDist, r, Math.PI * r, out)
}
