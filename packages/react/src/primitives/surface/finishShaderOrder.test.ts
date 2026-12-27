import * as THREE from 'three'
import { RectAreaLightNode, WebGPUBackend, WebGPURenderer } from 'three/webgpu'
import { lights, texture, uniform } from 'three/tsl'
import { beforeAll, describe, expect, it } from 'vitest'
import * as crackle from './finishCrackle'
import * as film from './finishFilm'
import * as brushed from './finishReliefBrushed'
import * as crumple from './finishReliefCrumple'
import * as dots from './finishReliefDots'
import * as fiber from './finishReliefFiber'
import * as glaze from './finishReliefGlaze'
import * as honeycomb from './finishReliefHoneycomb'
import * as orangePeel from './finishReliefOrangePeel'
import * as pile from './finishReliefPile'
import * as scatter from './finishScatter'
import * as sheen from './finishSheen'
import * as transmission from './finishTransmission'
import { createFinishMaterial } from './finishNodes'
import { createFinishUniforms, finishLayersOf, type FinishMeshPose } from './finishUniforms'
import { softboxTables } from './softboxTables'
import { resolveFinish, type SurfaceFinish } from './surfaceFinish'
import { unsetShaderReads } from './unsetShaderReads'

beforeAll(() => {
  RectAreaLightNode.setLTC(softboxTables())
})

const code = { crackle, film, sheen, scatter, transmission, brushed, crumple, dots, fiber, glaze, honeycomb, 'orange-peel': orangePeel, pile }
const reliefs = ['orange-peel', 'brushed', 'pile', 'glaze', 'crumple', 'fiber', 'dots', 'honeycomb'] as const
const poses = {
  'flat card': { facesCamera: true, bendable: false },
  'flat mesh in a scene': { facesCamera: false, bendable: false },
  'bendable mesh in a scene': { facesCamera: false, bendable: true },
} satisfies Record<string, FinishMeshPose>
const keys = {
  'point key': () => new THREE.PointLight(),
  'softbox key': () => new THREE.RectAreaLight(),
}

const everyLayer: SurfaceFinish = {
  color: '#2c5bb5',
  coat: { amount: 1, roughness: 0.1 },
  sheen: { amount: 1, color: '#ffffff', roughness: 0.5 },
  anisotropy: { amount: 0.5, rotation: 0.3 },
  film: { amount: 1, ior: 1.3, thickness: 400, variation: 0.2, scale: 200 },
  crackle: { amount: 1, scale: 40 },
  scatter: { amount: 1 },
  edge: { width: 8, rimColor: '#ffffff' },
}
const glass = { amount: 1, thickness: 22, dispersion: 0 }
const finishes = {
  'plain body': { color: '#2c5bb5' },
  'glass alone': { color: '#2c5bb5', transmission: glass },
  'glass with lit text': { color: '#2c5bb5', text: 'lit', transmission: glass },
  'glass over the capture': { transmission: glass },
  'every layer with lit text': { ...everyLayer, text: 'lit', transmission: glass },
  'every layer over the capture': { ...everyLayer, color: undefined, transmission: glass },
  ...Object.fromEntries(reliefs.map((kind) => [`glass with ${kind} relief`, { color: '#2c5bb5', transmission: glass, detail: { kind, scale: 4, depth: 0.1, angle: 30 } }])),
  ...Object.fromEntries(reliefs.map((kind) => [`every layer with ${kind} relief`, { ...everyLayer, transmission: glass, detail: { kind, scale: 4, depth: 0.1, angle: 30 } }])),
} satisfies Record<string, SurfaceFinish>

interface ShaderBuilder {
  readonly context: { material?: THREE.Material }
  readonly vertexShader: string
  readonly fragmentShader: string
  build(): void
}
const createNodeBuilder: (this: WebGPURenderer['backend'], object: THREE.Object3D, renderer: WebGPURenderer) => ShaderBuilder = Object.getOwnPropertyDescriptor(WebGPUBackend.prototype, 'createNodeBuilder')?.value

function room() {
  const { texture: map } = new THREE.WebGLRenderTarget(768, 1024)
  map.mapping = THREE.CubeUVReflectionMapping
  return map
}

function shadersOf(finish: SurfaceFinish, pose: FinishMeshPose, key: THREE.Light) {
  const canvas = Object.assign(Object.create(null), { width: 64, height: 64, style: {}, addEventListener() {}, removeEventListener() {} })
  const renderer = Object.assign(new WebGPURenderer({ canvas }), { hasFeature: () => false })
  const material = createFinishMaterial(
    { capture: texture(new THREE.Texture()), size: uniform(new THREE.Vector2(300, 200)), radii: uniform(new THREE.Vector4()), cornerMask: uniform(1), uniforms: createFinishUniforms(), keyKind: key instanceof THREE.RectAreaLight ? 'softbox' : 'point' },
    finishLayersOf(resolveFinish(finish), pose),
    code,
  )
  material.envMap = room()
  const builder = createNodeBuilder.call(renderer.backend, new THREE.Mesh(new THREE.PlaneGeometry(), material), renderer)
  Object.assign(builder, { scene: new THREE.Scene(), material, camera: new THREE.PerspectiveCamera(), lightsNode: lights([key, new THREE.DirectionalLight()]) })
  builder.context.material = material
  builder.build()
  return { vertex: builder.vertexShader, fragment: builder.fragmentShader }
}

describe('unsetShaderReads', () => {
  it.each([
    ['set in one branch and read after it', 'if ( a ) { v = 1.0; } b = v;', ['main: v']],
    ['set in one branch and read in the other', 'if ( a ) { v = 1.0; } else { b = v; }', ['main: v']],
    ['set in a loop and read after it', 'for ( var i = 0; i < 2; i ++ ) { v = 1.0; } b = v;', ['main: v']],
    ['set in one component and read whole', 'v.x = 1.0; b = v;', ['main: v']],
    ['read by its own first assignment', 'v = v + 1.0;', ['main: v']],
    ['set in both branches', 'if ( a ) { v = 1.0; } else { v = 2.0; } b = v;', []],
    ['set before the branch that reads it', 'v = 1.0; if ( a ) { b = v; }', []],
  ])('a value %s', (_name, body, reads) => {
    expect(unsetShaderReads('var<private> v : f32;\nfn main() {' + body + '}')).toEqual(reads)
  })
})

describe('a finish shader reads no value before it is set', () => {
  const cases = Object.entries(finishes).flatMap(([name, finish]) =>
    Object.entries(poses).flatMap(([pose, mesh]) => Object.entries(keys).map(([key, light]) => ({ name: `${name}, ${pose}, ${key}`, finish, mesh, light }))),
  )
  it.each(cases)('$name', ({ finish, mesh, light }) => {
    const { vertex, fragment } = shadersOf(finish, mesh, light())
    expect(fragment).toContain('fn main')
    expect({ vertex: unsetShaderReads(vertex), fragment: unsetShaderReads(fragment) }).toEqual({ vertex: [], fragment: [] })
  })
})
