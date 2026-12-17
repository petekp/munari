// @ts-expect-error -- three ships no types for RenderObject, whose key functions are the reference here
import RenderObject from 'three/src/renderers/common/RenderObject.js'
// @ts-expect-error -- three ships no types for WebGPUUtils, whose topology function the backend key reads
import WebGPUUtils from 'three/src/renderers/webgpu/utils/WebGPUUtils.js'
import ClippingContext from 'three/src/renderers/common/ClippingContext.js'
import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { ClippingGroup, LineBasicNodeMaterial, MeshBasicNodeMaterial, MeshPhysicalNodeMaterial, MeshStandardNodeMaterial, NodeFrame, SpriteNodeMaterial, WebGPUBackend, WebGPURenderer } from 'three/webgpu'
import { finishBackdrop } from './finishBackdrop'
import { passKeys, sharedKey } from './surfacePipelineKey'
import { drawableOf, passMaterials, startBuild } from './surfaceCompileBuild'

const backend = Object.assign(new WebGPUBackend(), {
  utils: Object.assign(Object.create(WebGPUUtils.prototype), {
    getSampleCountRenderContext: () => 1,
    getCurrentColorSpace: () => '',
    getCurrentColorFormat: () => '',
    getCurrentDepthStencilFormat: () => '',
  }),
})
const backendKey: (this: WebGPUBackend, renderObject: OracleRenderObject) => string = Object.getOwnPropertyDescriptor(WebGPUBackend.prototype, 'getRenderCacheKey')?.value

interface OracleRenderObject {
  readonly object: THREE.Object3D
  readonly material: THREE.Material
  readonly geometry: THREE.BufferGeometry
  readonly renderer: { readonly backend: WebGPUBackend }
  readonly context: { readonly id: number }
  readonly clippingContextCacheKey: string
  getGeometryCacheKey(): string
}

const clipping = new ClippingContext()
function clippingKey(object: THREE.Object3D): string {
  const groups: ClippingGroup[] = []
  for (let parent = object.parent; parent; parent = parent.parent) if (parent instanceof ClippingGroup && parent.enabled) groups.unshift(parent)
  return groups.reduce((context, group) => context.getGroupContext(group), clipping).cacheKey
}

function threeKey(object: THREE.Mesh | THREE.Points | THREE.Line | THREE.Sprite, material: THREE.Material): string {
  const renderObject: OracleRenderObject = {
    object,
    material,
    geometry: object.geometry,
    renderer: { backend },
    context: { id: 0 },
    clippingContextCacheKey: clippingKey(object),
    getGeometryCacheKey: RenderObject.prototype.getGeometryCacheKey,
  }
  return RenderObject.prototype.getMaterialCacheKey.call(renderObject) + '|' + backendKey.call(backend, renderObject)
}

interface Keyed {
  readonly label: string
  readonly three: string
  readonly ours: string
}

function keyed(label: string, object: THREE.Mesh | THREE.Points | THREE.Line | THREE.Sprite): Keyed {
  if (!(object.material instanceof THREE.Material)) throw new Error(label + ' needs a single material')
  return { label, three: threeKey(object, object.material), ours: sharedKey(object, object.material, '', false) }
}

function groupsBy(keys: readonly Keyed[], key: 'three' | 'ours'): Record<string, string> {
  return Object.fromEntries(keys.map((entry) => [entry.label, keys.find((other) => other[key] === entry[key])?.label ?? '']))
}

const plane = () => new THREE.PlaneGeometry()
const mesh = (material: THREE.Material, geometry: THREE.BufferGeometry = plane()) => new THREE.Mesh(geometry, material)

const cases = {
  'material properties three reads through getters': () => [
    keyed('opaque', mesh(new MeshStandardNodeMaterial())),
    keyed('opaque again', mesh(new MeshStandardNodeMaterial())),
    keyed('alpha tested', mesh(new MeshStandardNodeMaterial({ alphaTest: 0.5 }))),
    keyed('alpha tested again', mesh(new MeshStandardNodeMaterial({ alphaTest: 0.25 }))),
    keyed('physical', mesh(new MeshPhysicalNodeMaterial())),
    keyed('clearcoat', mesh(new MeshPhysicalNodeMaterial({ clearcoat: 1 }))),
    keyed('sprite', new THREE.Sprite(new SpriteNodeMaterial())),
    keyed('sprite without attenuation', new THREE.Sprite(new SpriteNodeMaterial({ sizeAttenuation: false }))),
  ],
  'pipeline state changed after keying': () => {
    const changes = {
      transparent: [true, false],
      blending: [THREE.AdditiveBlending, THREE.MultiplyBlending],
      premultipliedAlpha: [true, false],
      blendSrc: [THREE.OneFactor, THREE.DstColorFactor],
      blendDst: [THREE.OneFactor, THREE.SrcColorFactor],
      blendEquation: [THREE.SubtractEquation, THREE.MinEquation],
      blendSrcAlpha: [THREE.OneFactor, THREE.ZeroFactor],
      blendDstAlpha: [THREE.OneFactor, THREE.ZeroFactor],
      blendEquationAlpha: [THREE.SubtractEquation, THREE.MaxEquation],
      depthTest: [false, true],
      depthFunc: [THREE.GreaterDepth, THREE.AlwaysDepth],
      stencilFunc: [THREE.NeverStencilFunc, THREE.EqualStencilFunc],
      stencilFail: [THREE.ReplaceStencilOp, THREE.InvertStencilOp],
      stencilZFail: [THREE.ReplaceStencilOp, THREE.InvertStencilOp],
      stencilZPass: [THREE.ReplaceStencilOp, THREE.InvertStencilOp],
      stencilFuncMask: [0x0f, 0xf0],
      stencilWriteMask: [0x0f, 0xf0],
      polygonOffset: [true, false],
      polygonOffsetFactor: [1, 2],
      polygonOffsetUnits: [1, 2],
      side: [THREE.BackSide, THREE.DoubleSide],
      alphaToCoverage: [true, false],
    } satisfies Record<string, readonly [number | boolean, number | boolean]>
    return Object.entries(changes).flatMap(([property, [first, second]]) => {
      const drawn = mesh(new MeshBasicNodeMaterial())
      const before = keyed(property + ' as made', drawn)
      Object.assign(drawn.material, { [property]: first })
      const changed = keyed(property + ' changed', drawn)
      Object.assign(drawn.material, { [property]: second })
      return [before, changed, keyed(property + ' changed again', drawn)]
    })
  },
  'winding and topology': () => {
    const mirrored = mesh(new MeshBasicNodeMaterial())
    mirrored.scale.x = -1
    mirrored.updateMatrixWorld()
    const line = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(1, 0, 0)])
    return [
      keyed('plain', mesh(new MeshBasicNodeMaterial())),
      keyed('mirrored', mirrored),
      keyed('wireframe', mesh(new MeshBasicNodeMaterial({ wireframe: true }))),
      keyed('line', new THREE.Line(line, new LineBasicNodeMaterial())),
      keyed('line loop', new THREE.LineLoop(line, new LineBasicNodeMaterial())),
      keyed('line segments', new THREE.LineSegments(line, new LineBasicNodeMaterial())),
    ]
  },
  'objects drawn more than once': () => {
    const material = new MeshBasicNodeMaterial()
    const counted = (count: number) => Object.assign(mesh(material), { count })
    const batched = () => {
      const batch = new THREE.BatchedMesh(1, 4, 6, material)
      batch.addInstance(batch.addGeometry(plane()))
      return batch
    }
    const colored = batched()
    const uncolored = keyed('batched', colored)
    colored.setColorAt(0, new THREE.Color('red'))
    return [
      keyed('once', counted(1)),
      keyed('once again', counted(1)),
      keyed('twice', counted(2)),
      keyed('twice again', counted(2)),
      keyed('sprite thrice', Object.assign(new THREE.Sprite(new SpriteNodeMaterial()), { count: 3 })),
      keyed('instanced', new THREE.InstancedMesh(plane(), material, 1)),
      keyed('instanced again', new THREE.InstancedMesh(plane(), material, 1)),
      uncolored,
      keyed('batched with colors', colored),
      keyed('batched again', batched()),
    ]
  },
  'clipping groups': () => {
    const material = new MeshBasicNodeMaterial()
    const group = (planes: number, clipIntersection = false) => Object.assign(new ClippingGroup(), { clipIntersection, clippingPlanes: Array.from({ length: planes }, () => new THREE.Plane()) })
    const inside = (parent: THREE.Object3D) => {
      const child = mesh(material)
      parent.add(child)
      return child
    }
    const first = group(1)
    const nested = group(2, true)
    first.add(nested)
    const disabled = Object.assign(group(1), { enabled: false })
    const empty = group(0)
    first.add(empty)
    return [
      keyed('unclipped', mesh(material)),
      keyed('in first', inside(first)),
      keyed('in first again', inside(first)),
      keyed('in second', inside(group(1))),
      keyed('in nested', inside(nested)),
      keyed('in disabled', inside(disabled)),
      keyed('in a group without planes', inside(group(0))),
      keyed('in a group without planes, in first', inside(empty)),
    ]
  },
  'shadow flags': () => {
    const material = new MeshBasicNodeMaterial()
    return [
      keyed('neither', mesh(material)),
      keyed('casting', Object.assign(mesh(material), { castShadow: true })),
      keyed('receiving', Object.assign(mesh(material), { receiveShadow: true })),
      keyed('casting and receiving', Object.assign(mesh(material), { castShadow: true, receiveShadow: true })),
    ]
  },
  'geometry attributes swapped in place': () => {
    const swapped = mesh(new MeshBasicNodeMaterial())
    const { geometry } = swapped
    const positions = geometry.getAttribute('position')
    const snapshots = [keyed('as made', swapped)]
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(positions.count * 3), 3))
    snapshots.push(keyed('uv of three', swapped))
    geometry.setAttribute('normal', new THREE.Uint8BufferAttribute(new Uint8Array(positions.count * 3), 3, true))
    snapshots.push(keyed('normalized normal', swapped))
    geometry.morphAttributes.position = [positions.clone()]
    snapshots.push(keyed('one morph target', swapped))
    geometry.morphAttributes.position = [positions.clone()]
    snapshots.push(keyed('another morph target', swapped))
    geometry.morphAttributes.position = []
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute(new Float32Array(positions.count * 3), 3))
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(positions.count * 2), 2))
    snapshots.push(keyed('as made again', swapped))
    return snapshots
  },
} satisfies Record<string, () => Keyed[]>

describe('sharedKey', () => {
  it.each(Object.entries(cases))('groups %s as three keys them', (_name, keys) => {
    const drawn = keys()
    expect(groupsBy(drawn, 'ours')).toEqual(groupsBy(drawn, 'three'))
    expect(new Set(drawn.map((entry) => entry.three)).size).toBeGreaterThan(1)
  })
})

describe('passKeys', () => {
  it('keys each pass of a two-sided transparent presenter as the clone its build runs under', () => {
    const material = new MeshBasicNodeMaterial({ transparent: true, side: THREE.DoubleSide, colorWrite: false })
    const object = new THREE.Mesh(new THREE.PlaneGeometry(), material)
    const built = passMaterials(material).map((pass) => sharedKey(object, pass, 'scene', false))
    expect(passKeys(object, material, 'scene', true)).toEqual(built)
    expect(new Set(built).size).toBe(6)
  })
})

function standInFor(object: THREE.Mesh | THREE.Sprite, material: THREE.Material): THREE.Object3D {
  const compiled: THREE.Object3D[] = []
  const renderer = Object.assign(Object.create(WebGPURenderer.prototype), {
    compileAsync: async (standIn: THREE.Object3D) => {
      compiled.push(standIn)
    },
  })
  void startBuild(renderer, new THREE.Scene(), new THREE.PerspectiveCamera(), object, material).then(
    () => 'built',
    () => 'not collected by the stub renderer',
  )
  const [standIn] = compiled
  if (!standIn) throw new Error('startBuild compiled no stand-in')
  return standIn
}

describe('startBuild', () => {
  it('defers the glass backdrop copy until the real object draws in the same render', () => {
    const material = new MeshBasicNodeMaterial()
    const object = mesh(material)
    const compileObject = standInFor(object, material)
    const frame = new NodeFrame()
    let copies = 0
    frame.renderer = Object.assign(Object.create(WebGPURenderer.prototype), {
      getRenderTarget: () => null,
      getCanvasTarget: () => null,
      getDrawingBufferSize: (size: THREE.Vector2) => size.set(64, 64),
      copyFramebufferToTexture: () => { copies += 1 },
    })
    frame.renderId = 1
    frame.object = compileObject
    frame.updateBeforeNode(finishBackdrop)
    expect(copies).toBe(0)

    frame.object = object
    frame.updateBeforeNode(finishBackdrop)
    frame.updateBeforeNode(finishBackdrop)
    expect(copies).toBe(1)
  })

  it('compiles a stand-in three keys as the object it stands in for, for every object the canvas holds', () => {
    const material = new MeshBasicNodeMaterial()
    const mirrored = mesh(material)
    mirrored.scale.x = -1
    const clipped = mesh(material)
    Object.assign(new ClippingGroup(), { clippingPlanes: [new THREE.Plane()] }).add(clipped)
    const batch = new THREE.BatchedMesh(1, 4, 6, material)
    batch.addInstance(batch.addGeometry(plane()))
    const objects = {
      plain: mesh(material),
      twice: Object.assign(mesh(material), { count: 2 }),
      'sprite thrice': Object.assign(new THREE.Sprite(new SpriteNodeMaterial()), { count: 3 }),
      instanced: new THREE.InstancedMesh(plane(), material, 2),
      mirrored,
      clipped,
      batched: batch,
    }
    const held = Object.entries(objects).flatMap(([label, object]) => {
      object.updateMatrixWorld()
      const drawable = drawableOf(object)
      if (!drawable) return []
      const standIn = standInFor(object, drawable.material)
      if (!(standIn instanceof THREE.Mesh || standIn instanceof THREE.Sprite)) throw new Error(label + ' stand-in is not drawn as its object')
      return [{ label, object: threeKey(object, drawable.material), standIn: threeKey(standIn, drawable.material) }]
    })
    expect(held.map(({ label, standIn }) => [label, standIn])).toEqual(held.map(({ label, object }) => [label, object]))
    expect(held.length).toBeGreaterThan(1)
  })
})
