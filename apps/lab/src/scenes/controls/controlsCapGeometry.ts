// Controls cap geometry — the rounded face a piece of hardware wears, and the
// UV aim that centres its anchor box's texture on that face.

import * as THREE from 'three'
import type { useSurfaceAnchorBox } from '@petepetrash/munari'

export function roundedRectGeometry(width: number, height: number, radius: number) {
  const x = width / 2
  const y = height / 2
  const r = Math.min(radius, x, y)
  const shape = new THREE.Shape()
  shape.moveTo(-x + r, -y)
  shape.lineTo(x - r, -y)
  shape.quadraticCurveTo(x, -y, x, -y + r)
  shape.lineTo(x, y - r)
  shape.quadraticCurveTo(x, y, x - r, y)
  shape.lineTo(-x + r, y)
  shape.quadraticCurveTo(-x, y, -x, y - r)
  shape.lineTo(-x, -y + r)
  shape.quadraticCurveTo(-x, -y, -x + r, -y)
  return new THREE.ShapeGeometry(shape, 8)
}

export function aimCapAtAnchor(geometry: THREE.BufferGeometry, box: NonNullable<ReturnType<typeof useSurfaceAnchorBox>>) {
  const positions = geometry.getAttribute('position')
  const uvs = geometry.getAttribute('uv')
  const centerU = (box.uv.uMin + box.uv.uMax) / 2
  const centerV = (box.uv.vMin + box.uv.vMax) / 2
  for (let i = 0; i < positions.count; i++) {
    uvs.setXY(i, centerU + positions.getX(i), centerV + positions.getY(i))
  }
  uvs.needsUpdate = true
}
