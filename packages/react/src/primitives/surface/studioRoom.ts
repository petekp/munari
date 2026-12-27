// Studio room — the scene a SurfaceCanvas bakes for its finishes to reflect.
//
// A card facing the camera reflects what is behind the viewer, in a cone
// set by the perspective: at 1440×900 the mirror directions span about ±9°
// in elevation and ±29° in azimuth. The studio environment is one tone on
// every wall, with a broad panel overhead and a fill panel behind the viewer
// covering that cone; the gradient kind brightens that fill toward its top.
// It has no narrow strips: a rounded edge turns its normal about 10° per CSS
// px, so a 9° strip reflected as a band under one device pixel wide and
// aliased (m2 probe, 2026-11-25).
//
// A canvas with a panel of its own (`lighting.panel`) reflects the `empty`
// room, which leaves out the fill panel, so a black lacquer stays black around
// the panel. Every finish on that canvas shares it, and a
// matte card gets a little darker (docs/decisions/renderer.md #79).
//
// Ownership: this module owns the room's shapes and radiance. finishRig.tsx
// bakes it and disposes it. /gpu works out the same room in its shader
// (studioEnvSample and studioRoomIrradiance, packages/cli/src/finishAuthor.ts).

import * as THREE from 'three'

import type { FinishValues } from './surfaceFinish'

// Linear radiance. The walls set the fill under the key; the panels are
// what glossy and metal cards reflect. The behind-viewer fill is a trade:
// brighter keeps dark ink legible on aluminum, darker keeps lacquer deep.
// By eye, unmeasured.
const WALL = 0.22
const OVERHEAD = 1.2
const BEHIND = 0.6
// The gradient fill runs from FLOOR to SKY across the cards' mirror cone,
// ±9° in elevation, which at the panel's 7 units is about ±1.1 units. A
// coat reflects 4% of it, so the sky has to be several times the even fill
// for the falloff to show on a dark lacquer. By eye, unmeasured.
const GRADIENT_FLOOR = 0.12
const GRADIENT_SKY = 2.6
const GRADIENT_SPAN = 1.2

export type EnvironmentKind = FinishValues['environment']
/** A finish's environment, or the room without a fill panel, for a canvas with a panel of its own. */
export type StudioRoom = EnvironmentKind | 'empty'

function panel(radiance: number, width: number, height: number, position: readonly [number, number, number]): THREE.Mesh {
  const material = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide })
  material.color.setScalar(radiance)
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(width, height), material)
  mesh.position.set(...position)
  mesh.lookAt(0, 0, 0)
  return mesh
}

function gradientPanel(): THREE.Mesh {
  const geometry = new THREE.PlaneGeometry(10, 4, 1, 24)
  const position = geometry.getAttribute('position')
  const colors = new Float32Array(position.count * 3)
  for (let index = 0; index < position.count; index++) {
    const t = THREE.MathUtils.smoothstep(position.getY(index), -GRADIENT_SPAN, GRADIENT_SPAN)
    colors.fill(THREE.MathUtils.lerp(GRADIENT_FLOOR, GRADIENT_SKY, t), index * 3, index * 3 + 3)
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3))
  const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, vertexColors: true }))
  mesh.position.set(0, 0, 7)
  mesh.lookAt(0, 0, 0)
  return mesh
}

/** The studio as a scene to bake. World +z is toward the viewer, where SurfaceCanvas's camera looks from. */
export function studioScene(room: StudioRoom): THREE.Scene {
  const scene = new THREE.Scene()
  const wallMaterial = new THREE.MeshBasicMaterial({ side: THREE.BackSide })
  wallMaterial.color.setScalar(WALL)
  scene.add(new THREE.Mesh(new THREE.BoxGeometry(16, 12, 16), wallMaterial))
  // Overhead, a broad panel for the cards' top edges and the fill.
  scene.add(panel(OVERHEAD, 10, 10, [0, 5.9, 0]))
  // Behind the viewer, ±35° by ±16° around the view axis.
  if (room !== 'empty') scene.add(room === 'gradient' ? gradientPanel() : panel(BEHIND, 10, 4, [0, 0, 7]))
  return scene
}

export function disposeScene(scene: THREE.Scene): void {
  scene.traverse((object) => {
    if (!(object instanceof THREE.Mesh)) return
    object.geometry.dispose()
    if (object.material instanceof THREE.Material) object.material.dispose()
  })
}
