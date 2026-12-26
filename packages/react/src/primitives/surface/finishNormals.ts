// Finish normals — the card's axes a finish shades in, and the directions of
// a bent mesh that they follow.
//
// The law: moving a mesh's vertices leaves its normals as they were, so a
// bent plane lit by them shades as a flat one. Before each draw the finish
// writes the plane's directions (surfaceNormalLaw.ts) into the geometry's own
// `normal` attribute, because three rebuilds a mesh's pipeline when it gains
// an attribute. The finish writes only over the flat normals a plane starts
// with: a scene that writes its own keeps them, and so does a mesh that is no
// grid.
//
// A mesh with vertices to bend wears one material, flat or bent, and a
// uniform picks its axes. Built at the first bend instead, the material that
// reads these directions left the card lit as flat for 3 to 5 frames, then
// its highlight jumped (m2, 2026-12-26). While the mesh is flat the uniform
// is 0 and the axes are exactly a flat card's. A card of one cell has no
// vertices to bend and carries no code for it.
//
// A normal's length holds its smoothness, since the attribute has no fourth
// component and every other material normalizes what it reads. It never
// reaches 0, so those materials still have a direction to normalize.
//
// Turns are measured at the mesh's scale and stored in its own units. A
// match-dom mesh is a 1 × 1 plane scaled to its card, and unscaled, a crease
// of 30 degrees on a 100 px card measured as part of a curve (2026-12-26).
//
// Ownership: this module owns the attribute's contents and the axes.
// SurfaceFinishMaterial calls it before each draw; finishNodes.ts shades in
// the axes.

import * as THREE from 'three'
import type { Node } from 'three/webgpu'
import {
  clamp,
  cross,
  dFdx,
  dFdy,
  dot,
  float,
  length,
  modelViewMatrix,
  negateOnBackSide,
  normalFlat,
  normalGeometry,
  normalViewGeometry,
  normalize,
  positionView,
  select,
  sign,
  transformNormalToView,
  uv,
  varying,
  vec3,
  vec4,
} from 'three/tsl'
import type { FinishLayers } from './finishUniforms'
import { createPlaneNormals, planeColumns, type PlaneNormals } from './surfaceNormalLaw'

/** The length of a crease's normal. */
const CREASE_LENGTH = 1 / 256
// The deform law's flat tolerance of 0.001 px, as a share of a 330 px card:
// a mesh's own units need not be px.
const FLAT_SHARE = 3e-6
// A change of 1% in the mesh's proportions turns no direction by more than 0.3 degrees.
const PROPORTION_TOLERANCE = 0.01
/** The vertices of a plane of one cell. */
const ONE_CELL = 4

/** The card's axes in view space: x right, y up and z out of its face. */
export interface CardAxes {
  readonly right: Node<'vec3'>
  readonly up: Node<'vec3'>
  readonly out: Node<'vec3'>
}

// ── the attribute ──────────────────────────────────────────────────────

interface Float32Attribute extends THREE.BufferAttribute {
  readonly array: Float32Array
}

interface HeldNormals {
  readonly position: Float32Attribute
  readonly normal: Float32Attribute
  readonly normals: PlaneNormals
  /** The versions this module last saw or wrote. */
  positionVersion: number
  normalVersion: number
  proportions: Proportions
  bent: boolean
}

/** A mesh's scale on each axis, as shares of the largest. */
type Proportions = readonly [number, number, number]

// Null for a geometry whose normals are not this module's to write.
const heldNormals = new WeakMap<THREE.BufferGeometry, HeldNormals | null>()

function isFloat32(attribute: THREE.BufferAttribute | THREE.InterleavedBufferAttribute | undefined, itemSize: number): attribute is Float32Attribute {
  return attribute instanceof THREE.BufferAttribute && attribute.array instanceof Float32Array && attribute.itemSize === itemSize
}

function facesOut({ array }: Float32Attribute): boolean {
  return array.every((value, i) => value === (i % 3 === 2 ? 1 : 0))
}

function holdNormals(geometry: THREE.BufferGeometry): HeldNormals | null {
  const position = geometry.getAttribute('position')
  const normal = geometry.getAttribute('normal')
  const texCoord = geometry.getAttribute('uv')
  if (!isFloat32(position, 3) || !isFloat32(normal, 3) || !isFloat32(texCoord, 2)) return null
  const columns = planeColumns(texCoord.array)
  if (columns === 0 || !facesOut(normal)) return null
  return {
    position, normal,
    normals: createPlaneNormals(columns, position.count / columns),
    positionVersion: -1, normalVersion: normal.version, proportions: [1, 1, 1], bent: false,
  }
}

const columnScale = new THREE.Vector3()

function proportionsOf(matrixWorld: THREE.Matrix4): Proportions {
  columnScale.setFromMatrixScale(matrixWorld)
  const x = Math.abs(columnScale.x)
  const y = Math.abs(columnScale.y)
  const z = Math.abs(columnScale.z)
  const largest = Math.max(x, y, z)
  return largest > 0 ? [x / largest, y / largest, z / largest] : [1, 1, 1]
}

function sameProportions(a: Proportions, b: Proportions): boolean {
  return a.every((value, axis) => Math.abs(value - (b[axis] ?? 0)) <= PROPORTION_TOLERANCE * Math.max(value, b[axis] ?? 0))
}

function isBent({ position, proportions }: HeldNormals): boolean {
  let left = Infinity
  let right = -Infinity
  let back = Infinity
  let front = -Infinity
  for (let i = 0; i < position.count; i++) {
    left = Math.min(left, position.getX(i))
    right = Math.max(right, position.getX(i))
    back = Math.min(back, position.getZ(i))
    front = Math.max(front, position.getZ(i))
  }
  return (front - back) * proportions[2] > (right - left) * proportions[0] * FLAT_SHARE
}

function writeNormals({ normal, normals, position, proportions }: HeldNormals): void {
  normals.update(position.array, proportions)
  const { values } = normals
  for (let i = 0; i < normal.count; i++) {
    // three divides a normal by the mesh's scale, so the stored one is multiplied by it.
    const x = (values[i * 4] ?? 0) * proportions[0]
    const y = (values[i * 4 + 1] ?? 0) * proportions[1]
    const z = (values[i * 4 + 2] ?? 0) * proportions[2]
    const smoothness = CREASE_LENGTH + (1 - CREASE_LENGTH) * (values[i * 4 + 3] ?? 0)
    const scale = smoothness / Math.max(Math.sqrt(x * x + y * y + z * z), 1e-12)
    normal.setXYZ(i, x * scale, y * scale, z * scale)
  }
}

function heldFor(geometry: THREE.BufferGeometry): HeldNormals | null {
  const held = heldNormals.get(geometry)
  const replaced = held && (geometry.getAttribute('position') !== held.position || geometry.getAttribute('normal') !== held.normal)
  if (held !== undefined && !replaced) return held
  const fresh = holdNormals(geometry)
  heldNormals.set(geometry, fresh)
  return fresh
}

/** Whether `geometry` is a plane of more than one cell whose normals the finish may write. */
export function canBend(geometry: THREE.BufferGeometry): boolean {
  const held = heldFor(geometry)
  return held !== null && held.position.count > ONE_CELL
}

/** Brings the normals of `mesh`'s geometry up to date with its positions and its scale. True while they hold the directions of a bend. */
export function refreshFinishNormals({ geometry, matrixWorld }: Pick<THREE.Mesh, 'geometry' | 'matrixWorld'>): boolean {
  const held = heldFor(geometry)
  if (!held) return false
  const { normal, position } = held
  if (normal.version !== held.normalVersion) {
    heldNormals.set(geometry, null)
    return false
  }
  const proportions = proportionsOf(matrixWorld)
  const unchanged = held.positionVersion === position.version && sameProportions(held.proportions, proportions)
  if (unchanged) return held.bent
  held.positionVersion = position.version
  held.proportions = proportions
  const wasBent = held.bent
  held.bent = isBent(held)
  if (!held.bent && !wasBent) return false
  if (held.bent) writeNormals(held)
  else for (let i = 0; i < normal.count; i++) normal.setXYZ(i, 0, 0, 1)
  normal.needsUpdate = true
  held.normalVersion = normal.version
  return held.bent
}

// ── the axes ───────────────────────────────────────────────────────────

/**
 * The axes of a mesh that lies flat, or null for a match-dom mesh, which
 * shares the camera's rotation, so the card's frame is view space. Any other
 * turns with its geometry's normal and its x axis, normalized because the
 * plane's scale sizes it. That normal is not `normalView`, which three
 * replaces with the finished normal once a material sets one: the axes then
 * held the rounded edge already, and the rim of a card in a scene was up to
 * 240 levels of 255 off the same card matched to the page (m2, 2026-12-26).
 */
function flatAxes(frame: FinishLayers['frame']): CardAxes | null {
  if (frame === 'camera') return null
  const out = normalize(negateOnBackSide(normalViewGeometry))
  const right = normalize(modelViewMatrix.mul(vec4(1, 0, 0, 0)).xyz)
  return { right, up: normalize(cross(out, right)), out }
}

/** `value`, or `fallback` where `value` has no length to give a direction. */
function directionOr(value: Node<'vec3'>, fallback: Node<'vec3'>, shortest: number): Node<'vec3'> {
  // A sum, because `select` puts the code its two sides share with the rest of
  // the shader in one branch only. With the axes behind a `select`, bent
  // meshes in a scene drew black (2026-12-26).
  const isShort = select(dot(value, value).greaterThan(shortest * shortest), float(0), float(1))
  return normalize(value.add(fallback.mul(isShort)))
}

/**
 * The axes of a mesh that bends. Out is the blended normal, and what it lacks
 * of full smoothness the triangle's own direction fills, so a fold stays
 * sharp. Right follows the texture's u along the bend.
 */
function bentAxes(): Pick<CardAxes, 'right' | 'out'> {
  const smoothness = clamp(length(normalGeometry).sub(CREASE_LENGTH).div(1 - CREASE_LENGTH), float(0), float(1))
  const weighted = varying(vec4(transformNormalToView(normalGeometry).mul(smoothness), smoothness))
  const blended = negateOnBackSide(weighted.xyz).add(normalFlat.mul(float(1).sub(weighted.w)))
  const out = directionOr(blended, normalFlat, 1e-3)
  const texCoord = uv()
  const across = dFdx(texCoord)
  const down = dFdy(texCoord)
  const turn = sign(across.x.mul(down.y).sub(across.y.mul(down.x)))
  const tangent = dFdx(positionView).mul(down.y).sub(dFdy(positionView).mul(across.y)).mul(turn)
  const along = tangent.sub(out.mul(dot(out, tangent)))
  return { right: directionOr(along, normalize(modelViewMatrix.mul(vec4(1, 0, 0, 0)).xyz), 1e-12), out }
}

/** The card's axes in view space, or null when they are the camera's. `bent` is 1 while the mesh is bent and 0 while it is flat. */
export function cardAxes({ frame, bendable }: Pick<FinishLayers, 'frame' | 'bendable'>, bent: Node<'float'>): CardAxes | null {
  const flat = flatAxes(frame)
  if (!bendable) return flat
  const bend = bentAxes()
  // At 0 this is exactly the flat axis. A `select` would build one side
  // alone, as directionOr says.
  const either = (whenFlat: Node<'vec3'>, whenBent: Node<'vec3'>) => whenFlat.mul(float(1).sub(bent)).add(whenBent.mul(bent))
  const right = either(flat?.right ?? vec3(1, 0, 0), bend.right)
  const out = either(flat?.out ?? vec3(0, 0, 1), bend.out)
  return { right, up: normalize(cross(out, right)), out }
}
