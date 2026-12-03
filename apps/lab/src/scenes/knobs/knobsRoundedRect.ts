// Knobs rounded rects — the panel's DOM corner as three.js outlines.

import * as THREE from 'three'

/** The panel's rounded rect, centered on the origin — one path builder
 *  for the rim extrusion, the face shade, and anything else that must
 *  wear the corner the DOM authored. */
export function roundedRectOutline(w: number, h: number, r: number): THREE.Shape {
  const outline = new THREE.Shape()
  outline.moveTo(-w / 2 + r, -h / 2)
  outline.lineTo(w / 2 - r, -h / 2)
  outline.absarc(w / 2 - r, -h / 2 + r, r, -Math.PI / 2, 0, false)
  outline.lineTo(w / 2, h / 2 - r)
  outline.absarc(w / 2 - r, h / 2 - r, r, 0, Math.PI / 2, false)
  outline.lineTo(-w / 2 + r, h / 2)
  outline.absarc(-w / 2 + r, h / 2 - r, r, Math.PI / 2, Math.PI, false)
  outline.lineTo(-w / 2, -h / 2 + r)
  outline.absarc(-w / 2 + r, -h / 2 + r, r, Math.PI, Math.PI * 1.5, false)
  return outline
}

/** The same rounded rect as a Path (for cutting holes), centered at
 *  (cx, cy) in the parent outline's local space. */
export function roundedRectPath(cx: number, cy: number, w: number, h: number, r: number): THREE.Path {
  const p = new THREE.Path()
  p.moveTo(cx - w / 2 + r, cy - h / 2)
  p.lineTo(cx + w / 2 - r, cy - h / 2)
  p.absarc(cx + w / 2 - r, cy - h / 2 + r, r, -Math.PI / 2, 0, false)
  p.lineTo(cx + w / 2, cy + h / 2 - r)
  p.absarc(cx + w / 2 - r, cy + h / 2 - r, r, 0, Math.PI / 2, false)
  p.lineTo(cx - w / 2 + r, cy + h / 2)
  p.absarc(cx - w / 2 + r, cy + h / 2 - r, r, Math.PI / 2, Math.PI, false)
  p.lineTo(cx - w / 2, cy - h / 2 + r)
  p.absarc(cx - w / 2 + r, cy - h / 2 + r, r, Math.PI, Math.PI * 1.5, false)
  return p
}
