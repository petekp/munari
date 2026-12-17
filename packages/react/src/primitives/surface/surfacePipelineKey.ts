// Pipeline keys — what makes three build an object a new pipeline, as one
// string per object, material and scene.
//
// The law: two draws share a pipeline exactly when three would key them the
// same, so a held look is reused only under an equal key and a build is
// shared only by equal keys (decisions.md #81). three 0.186 keys a draw
// twice. Its node build is keyed by RenderObject.getMaterialCacheKey, plus
// getDynamicCacheKey for the lights and environment, which sceneKey covers.
// Its pipeline is keyed by WebGPUBackend.getRenderCacheKey, which reads the
// blend, depth, stencil and polygon-offset state by exact value, the
// primitive topology and a mesh's winding. Neither is usable before a draw:
// both need a render object, which three makes only inside one. So this
// module follows both, and surfacePipelineKey.test.ts checks it against
// three's own functions.
//
// The faults, found by reading three's source in review of #121 and confirmed
// by that test on 2026-12-02: the key read only a material's own fields, so
// `alphaTest` and the physical getters (`clearcoat`, `sheen`...) were
// missed; it reduced blend factors and depth functions to on or off; it keyed
// by uuid only an InstancedMesh, not every object drawn more than once; it
// had no BatchedMesh textures, clipping group, topology or winding; and it
// rebuilt a geometry's key only when the attribute count changed. Each let
// two draws that three builds apart share one build, so the second draw's
// build ran inside the draw: its node build on the main thread, and its
// pipeline with the blocking call wherever its shader or pipeline state
// differed. The test checks the keys, not the stalls. The other faults these
// keys follow are in surfaceCompile.ts's preamble.
//
// Ownership: arithmetic on three's state only; nothing here builds or holds.

import * as THREE from 'three'
import { ClippingGroup } from 'three/webgpu'
import { flagsKey, passFlags, passSides, type WriteFlags } from './surfaceCompileBuild'

// ── material ───────────────────────────────────────────────────────────

// three keys a material by its own properties and its prototype chain's
// getters (getKeys in RenderObject.js), skipping these. Each number is
// reduced to zero or not except `side`, and each texture to its mapping and
// sampler (RenderObject.getMaterialCacheKey). It rebuilds on `version`.
const UNKEYED = /^(is[A-Z]|_)|^(visible|version|uuid|name|opacity|userData)$/

// The pipeline state three's backend keys by exact value
// (WebGPUBackend.getRenderCacheKey). It reaches the pipeline without a
// version bump, so it is read at every draw. The write flags are keyed apart
// (`flagsKey`): a presenter's look builds every set it draws with.
const PIPELINE_STATE = [
  'transparent', 'blending', 'premultipliedAlpha',
  'blendSrc', 'blendDst', 'blendEquation', 'blendSrcAlpha', 'blendDstAlpha', 'blendEquationAlpha',
  'depthTest', 'depthFunc',
  'stencilFunc', 'stencilFail', 'stencilZFail', 'stencilZPass', 'stencilFuncMask', 'stencilWriteMask',
  'polygonOffset', 'polygonOffsetFactor', 'polygonOffsetUnits',
  'side', 'alphaToCoverage',
] as const
const READ_APART = new Set<string>([...PIPELINE_STATE, 'colorWrite', 'depthWrite', 'stencilWrite'])

/** A material property's value as three reads it: a texture, a number, an object, or another primitive. */
type MaterialValue = THREE.Texture | THREE.Color | THREE.Vector2 | THREE.Euler | number | string | boolean | null | undefined
type Getter = readonly [name: string, read: (this: THREE.Material) => MaterialValue]

const getterLists = new WeakMap<THREE.Material['constructor'], readonly Getter[]>()
function gettersOf(material: THREE.Material): readonly Getter[] {
  const cached = getterLists.get(material.constructor)
  if (cached) return cached
  const getters: Getter[] = []
  for (let prototype = Object.getPrototypeOf(material); prototype; prototype = Object.getPrototypeOf(prototype)) {
    for (const [name, { get }] of Object.entries(Object.getOwnPropertyDescriptors(prototype))) if (get) getters.push([name, get])
  }
  getterLists.set(material.constructor, getters)
  return getters
}

function valueKey(property: string, value: MaterialValue): string {
  if (value instanceof THREE.Texture) return `{${value.mapping}${value.magFilter}${value.minFilter}${value.wrapS}${value.wrapT}${'wrapR' in value ? value.wrapR : ''}},`
  if (Number.isFinite(value)) return (property === 'side' ? String(value) : value !== 0 ? '1' : '0') + ','
  if (value instanceof Function) return String(value) + ','
  if (Object(value) === value) return '{},'
  return String(value) + ','
}

// By material and version: three rechecks a render object's key only when
// the version moves or the object needs an update (RenderObjects.get).
const materialKeys = new WeakMap<THREE.Material, { readonly version: number; readonly key: string }>()
function materialKey(material: THREE.Material): string {
  const cached = materialKeys.get(material)
  if (cached?.version === material.version) return cached.key
  let key = material.customProgramCacheKey()
  const keyed = (property: string) => !UNKEYED.test(property) && !READ_APART.has(property)
  for (const [property, value] of Object.entries(material)) if (keyed(property)) key += valueKey(property, value)
  for (const [property, read] of gettersOf(material)) if (keyed(property)) key += valueKey(property, read.call(material))
  materialKeys.set(material, { version: material.version, key })
  return key
}

// By the values themselves, compared at each draw: comparing them costs less
// than writing them out again.
const stateKeys = new WeakMap<THREE.Material, { readonly values: readonly MaterialValue[]; readonly key: string }>()
function pipelineStateKey(material: THREE.Material, side: THREE.Side): string {
  const cached = stateKeys.get(material)
  if (cached && PIPELINE_STATE.every((property, index) => cached.values[index] === (property === 'side' ? side : material[property]))) return cached.key
  const values = PIPELINE_STATE.map((property) => (property === 'side' ? side : material[property]))
  const key = values.join(',') + ','
  stateKeys.set(material, { values, key })
  return key
}

// ── geometry ───────────────────────────────────────────────────────────

// What the key below reads, by identity: an attribute or morph target
// replaced in place changes the key without changing the attribute count.
function geometryParts(geometry: THREE.BufferGeometry): unknown[] {
  const parts: unknown[] = [geometry.index !== null]
  for (const name in geometry.attributes) parts.push(name, geometry.attributes[name])
  for (const [name, targets] of Object.entries(geometry.morphAttributes)) parts.push(name, ...targets)
  return parts
}

// geometryParts compared without building it: this runs at every draw.
function sameParts(geometry: THREE.BufferGeometry, parts: readonly unknown[]): boolean {
  let at = 0
  if (parts[at++] !== (geometry.index !== null)) return false
  for (const name in geometry.attributes) if (parts[at++] !== name || parts[at++] !== geometry.attributes[name]) return false
  for (const [name, targets] of Object.entries(geometry.morphAttributes)) {
    if (parts[at++] !== name) return false
    for (const target of targets) if (parts[at++] !== target) return false
  }
  return at === parts.length
}

const geometryKeys = new WeakMap<THREE.BufferGeometry, { readonly parts: readonly unknown[]; readonly key: string }>()
function geometryKey(geometry: THREE.BufferGeometry): string {
  const cached = geometryKeys.get(geometry)
  if (cached && sameParts(geometry, cached.parts)) return cached.key
  const parts = geometryParts(geometry)
  let key = geometry.index ? 'i' : ''
  for (const name of Object.keys(geometry.attributes).sort()) {
    const attribute = geometry.getAttribute(name)
    const layout = attribute instanceof THREE.InterleavedBufferAttribute ? `${attribute.data.stride}.${attribute.offset}.` : ''
    key += name + layout + attribute.itemSize + (attribute.normalized ? 'n' : '') + ','
  }
  // three shares a morph texture only between equal targets
  // (RenderObject.getGeometryCacheKey), so each target is keyed by identity.
  for (const [name, targets] of Object.entries(geometry.morphAttributes).sort(([a], [b]) => (a < b ? -1 : 1))) {
    key += 'm' + name + targets.map((target) => (target instanceof THREE.BufferAttribute ? target.id : '-')).join('.') + ','
  }
  geometryKeys.set(geometry, { parts, key })
  return key
}

// ── object ─────────────────────────────────────────────────────────────

// The primitive topology three's backend keys (WebGPUUtils.getPrimitiveTopology).
function topologyKey(object: THREE.Object3D, material: THREE.Material): string {
  if (object instanceof THREE.Points) return 'P'
  if (object instanceof THREE.LineSegments || (object instanceof THREE.Mesh && 'wireframe' in material && material.wireframe === true)) return 'L'
  if (object instanceof THREE.Line) return 'S'
  if (object instanceof THREE.Mesh) return 'T'
  return '-'
}

/**
 * The clipping context three draws `object` under: one per enabled
 * ClippingGroup, keyed by the nearest one and the planes of the groups
 * around it. A group with no planes of its own keeps three's empty key
 * (ClippingContext.update).
 */
function clippingKey(object: THREE.Object3D): string {
  let nearest: ClippingGroup | null = null
  let intersection = 0
  let union = 0
  for (let parent = object.parent; parent; parent = parent.parent) {
    if (!(parent instanceof ClippingGroup) || !parent.enabled) continue
    nearest ??= parent
    if (parent.clipIntersection) intersection += parent.clippingPlanes.length
    else union += parent.clippingPlanes.length
  }
  return nearest && nearest.clippingPlanes.length > 0 ? `${nearest.id}:${intersection}:${union}` : ''
}

/** The objects `object` keys its build by identity, as three does (RenderObject.getMaterialCacheKey). */
function identityKey(object: THREE.Object3D): string {
  let key = ''
  // three reads a batch's data textures, which its types do not declare.
  if (object instanceof THREE.BatchedMesh && '_matricesTexture' in object && object._matricesTexture instanceof THREE.Texture) key += 'b' + object._matricesTexture.uuid
  if (object instanceof THREE.BatchedMesh && '_colorsTexture' in object && object._colorsTexture instanceof THREE.Texture) key += 'c' + object._colorsTexture.uuid
  const drawnMoreThanOnce = (object instanceof THREE.Mesh || object instanceof THREE.Sprite) && object.count > 1
  if (object instanceof THREE.InstancedMesh || drawnMoreThanOnce) key += 'n' + object.uuid
  return key
}

/**
 * What would make three build a new pipeline for `object` drawn with
 * `material`: the material and
 * that material's version, the properties three keys, the geometry's layout,
 * and the scene's environment, fog and lights. A version bump can change the
 * shader, so it starts a build even when it changes nothing; that build hits
 * three's cache and lands in a frame or two. A presenter's write flags are
 * left out: its look builds every variant it draws with.
 */
export function pipelineKey(object: THREE.Object3D, material: THREE.Material, scene: string, presenter: boolean): string {
  return withObjectAndScene(materialPipelineKey(object, material, presenter), object, scene)
}

/**
 * The part of `pipelineKey` that `material` sets. A build that clones the
 * material reads this part when it makes the clones, because a pipeline-state
 * field can change on the material afterwards without a version bump.
 */
export function materialPipelineKey(object: THREE.Object3D, material: THREE.Material, presenter: boolean): string {
  return material.uuid + material.version + materialSharedKey(object, material, presenter)
}

/** `pipelineKey` from its material part and the object and scene as they are now. */
export function withObjectAndScene(materialPart: string, object: THREE.Object3D, scene: string): string {
  return materialPart + '|' + objectStateKey(object) + '|' + scene
}

function materialSharedKey(object: THREE.Object3D, material: THREE.Material, presenter: boolean, flags: WriteFlags = material, side = material.side): string {
  const key = materialKey(material) + pipelineStateKey(material, side) + topologyKey(object, material)
  return presenter ? key : key + flagsKey(flags)
}

/**
 * The part of an object's pipeline key that three shares between objects:
 * two objects with equal shared keys use one node build and one pipeline.
 * An instanced mesh, a batched mesh and any object drawn more than once key
 * their builds by their own identity, so they share nothing. `flags` and
 * `side` key `material` as a clone set to them would be keyed, without the
 * clone.
 */
export function sharedKey(object: THREE.Object3D, material: THREE.Material, scene: string, presenter: boolean, flags?: WriteFlags, side?: THREE.Side): string {
  return withObjectAndScene(materialSharedKey(object, material, presenter, flags, side), object, scene)
}

/** The shared key of each pass `object` draws `material` with, keyed as `passMaterials`' clones are, without them. */
export function passKeys(object: THREE.Object3D, material: THREE.Material, scene: string, presenter: boolean): string[] {
  return passFlags(material, presenter).flatMap((flags) => passSides(material).map((side) => sharedKey(object, material, scene, false, flags, side)))
}

/**
 * The part of an object's shared key that the object sets, not its
 * material: its geometry's layout, its winding, skinning and morph count,
 * the identity three keys it by, its clipping and `receiveShadow`. A look
 * built under another object state has none of the pipelines the object
 * now needs.
 */
export function objectStateKey(object: THREE.Object3D): string {
  let key = ''
  if ('geometry' in object && object.geometry instanceof THREE.BufferGeometry) key += geometryKey(object.geometry)
  // three sets a mesh with a mirroring world matrix to wind clockwise.
  if (object instanceof THREE.Mesh && object.matrixWorld.determinantAffine() < 0) key += 'w'
  if (object instanceof THREE.SkinnedMesh) key += 's' + object.skeleton.bones.length
  if (object instanceof THREE.Mesh) key += object.morphTargetInfluences?.length ?? 0
  return key + identityKey(object) + '|' + clippingKey(object) + (object.receiveShadow ? 'r' : '')
}

/**
 * The canvas's shared key for `object` drawn with `material`, without the
 * scene and the render target, which a bake keys itself.
 */
export function bakeObjectKey(object: THREE.Object3D, material: THREE.Material): string {
  return sharedKey(object, material, '', false)
}

export function sceneKey(scene: THREE.Scene, lights: readonly THREE.Light[], shadows: boolean): string {
  let key = (scene.environment?.uuid ?? '-') + (scene.fog ? scene.fog.constructor.name : '-') + (shadows ? 's' : '')
  for (const light of lights) key += ' ' + light.id + (light.castShadow ? 's' : '')
  return key
}

/** The key of a material's build under another set of write flags (`crossings`). */
export const crossingKey = (object: Parameters<typeof sharedKey>[0], built: THREE.Material, flags: Parameters<typeof flagsKey>[0], signature: string) => `${sharedKey(object, built, signature, false)} as ${flagsKey(flags)}`
