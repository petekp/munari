// Knobs rounded rects — the panel's DOM corner as three.js outlines.

import * as THREE from 'three'

function traceRoundedRect<P extends THREE.Path>(path: P, cx: number, cy: number, w: number, h: number, r: number): P {
  path.moveTo(cx - w / 2 + r, cy - h / 2)
  path.lineTo(cx + w / 2 - r, cy - h / 2)
  path.absarc(cx + w / 2 - r, cy - h / 2 + r, r, -Math.PI / 2, 0, false)
  path.lineTo(cx + w / 2, cy + h / 2 - r)
  path.absarc(cx + w / 2 - r, cy + h / 2 - r, r, 0, Math.PI / 2, false)
  path.lineTo(cx - w / 2 + r, cy + h / 2)
  path.absarc(cx - w / 2 + r, cy + h / 2 - r, r, Math.PI / 2, Math.PI, false)
  path.lineTo(cx - w / 2, cy - h / 2 + r)
  path.absarc(cx - w / 2 + r, cy - h / 2 + r, r, Math.PI, Math.PI * 1.5, false)
  return path
}

/** The panel's rounded rect, centered on the origin — one path builder
 *  for the rim extrusion, the face shade, and anything else that must
 *  wear the corner the DOM authored. */
export function roundedRectOutline(w: number, h: number, r: number): THREE.Shape {
  return traceRoundedRect(new THREE.Shape(), 0, 0, w, h, r)
}

/** The same rounded rect as a Path (for cutting holes), centered at
 *  (cx, cy) in the parent outline's local space. */
export function roundedRectPath(cx: number, cy: number, w: number, h: number, r: number): THREE.Path {
  return traceRoundedRect(new THREE.Path(), cx, cy, w, h, r)
}
