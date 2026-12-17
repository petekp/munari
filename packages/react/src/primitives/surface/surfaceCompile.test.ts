import { describe, expect, it, vi } from 'vitest'
import * as THREE from 'three'
import { BundleGroup, MeshBasicNodeMaterial, MeshStandardNodeMaterial, WebGPURenderer } from 'three/webgpu'
import { createSurfaceCompiler, type SurfaceCompilation, type SurfaceCompiler } from './surfaceCompile'
import { rerecordBundles, type HeldObject } from './surfaceHold'

function stubRenderer(compiled: THREE.Object3D[]): WebGPURenderer {
  return Object.assign(Object.create(WebGPURenderer.prototype), {
    shadowMap: { enabled: false },
    toneMapping: THREE.NoToneMapping,
    outputColorSpace: THREE.SRGBColorSpace,
    compileAsync: async (standIn: THREE.Object3D) => {
      standIn.onBeforeRender(Object.create(WebGPURenderer.prototype), new THREE.Scene(), new THREE.PerspectiveCamera(), new THREE.BufferGeometry(), new THREE.MeshBasicMaterial(), new THREE.Group())
      compiled.push(standIn)
    },
  })
}

async function finish(compiler: SurfaceCompiler, compilation: SurfaceCompilation, scene: THREE.Scene, camera: THREE.Camera) {
  let finished = false
  void compilation.ready.then(() => {
    finished = true
  })
  for (let draw = 0; draw < 10 && !finished; draw++) {
    await new Promise((resolve) => setTimeout(resolve, 0))
    compiler.start(scene, camera)
  }
  if (!finished) throw new Error('the compilation never finished')
}

function presenterInScene() {
  const scene = new THREE.Scene()
  const presenter = new THREE.Mesh(new THREE.PlaneGeometry(), new MeshBasicNodeMaterial())
  scene.add(presenter)
  return { scene, presenter, camera: new THREE.PerspectiveCamera() }
}

function gatedRenderer() {
  const gates = new Map<string, { opened: Promise<void>; open: () => void }>()
  const gateFor = (type: string) => {
    let gate = gates.get(type)
    if (!gate) {
      let open = () => {}
      const opened = new Promise<void>((resolve) => {
        open = resolve
      })
      gate = { opened, open }
      gates.set(type, gate)
    }
    return gate
  }
  const renderer: WebGPURenderer = Object.assign(Object.create(WebGPURenderer.prototype), {
    shadowMap: { enabled: false },
    toneMapping: THREE.NoToneMapping,
    outputColorSpace: THREE.SRGBColorSpace,
    compileAsync: (standIn: THREE.Mesh) => {
      standIn.onBeforeRender(Object.create(WebGPURenderer.prototype), new THREE.Scene(), new THREE.PerspectiveCamera(), new THREE.BufferGeometry(), new THREE.MeshBasicMaterial(), new THREE.Group())
      if (!(standIn.material instanceof THREE.Material)) throw new Error('a stand-in with one material')
      return gateFor(standIn.material.type).opened
    },
  })
  const settle = async (type: string) => {
    gateFor(type).open()
    for (let turn = 0; turn < 5; turn++) await new Promise((resolve) => setTimeout(resolve, 0))
  }
  return { renderer, settle }
}

function drawn(compiler: SurfaceCompiler, scene: THREE.Scene, camera: THREE.Camera): void {
  compiler.start(scene, camera)
  compiler.hold(scene, camera)()
}

describe('a presenter compilation', () => {
  it('builds a presenter mirrored since the last matrix update for its mirrored winding', () => {
    const compiled: THREE.Object3D[] = []
    const compiler = createSurfaceCompiler(stubRenderer(compiled), () => {})
    const { scene, presenter, camera } = presenterInScene()
    scene.updateMatrixWorld()
    presenter.scale.x = -1
    compiler.compile(presenter, presenter.material)
    compiler.start(scene, camera)
    expect(compiled.map((standIn) => standIn.matrixWorld.determinant() < 0)).toEqual(compiled.map(() => true))
    expect(compiled.length).toBeGreaterThan(0)
  })

  it('holds a presenter that mirrored while its build ran, until its mirrored look is built', async () => {
    const compiler = createSurfaceCompiler(stubRenderer([]), () => {})
    const { scene, presenter, camera } = presenterInScene()
    const material = presenter.material
    const compilation = compiler.compile(presenter, material)
    compiler.start(scene, camera)
    presenter.scale.x = -1
    await finish(compiler, compilation, scene, camera)
    compiler.adopt(presenter, compilation)
    const restore = compiler.hold(scene, camera)
    const drawnWith = presenter.material
    restore()
    expect(drawnWith).not.toBe(material)
    expect(presenter.material).toBe(material)
  })

  it('holds a presenter whose pipeline state changed without a version bump between compile and start', async () => {
    const compiler = createSurfaceCompiler(stubRenderer([]), () => {})
    const { scene, presenter, camera } = presenterInScene()
    const material = presenter.material
    const compilation = compiler.compile(presenter, material)
    material.side = THREE.DoubleSide
    compiler.start(scene, camera)
    await finish(compiler, compilation, scene, camera)
    compiler.adopt(presenter, compilation)
    const restore = compiler.hold(scene, camera)
    const drawnWith = presenter.material
    restore()
    expect(drawnWith).not.toBe(material)
    expect(drawnWith.side).toBe(THREE.FrontSide)
  })

  it('draws an adopted presenter whose state is unchanged with its own material', async () => {
    const compiler = createSurfaceCompiler(stubRenderer([]), () => {})
    const { scene, presenter, camera } = presenterInScene()
    const material = presenter.material
    const compilation = compiler.compile(presenter, material)
    compiler.start(scene, camera)
    await finish(compiler, compilation, scene, camera)
    compiler.adopt(presenter, compilation)
    const restore = compiler.hold(scene, camera)
    const drawnWith = presenter.material
    restore()
    expect(drawnWith).toBe(material)
  })

  it('counts a presenter as held back from its compile until it is adopted', async () => {
    const compiler = createSurfaceCompiler(stubRenderer([]), () => {})
    const { scene, presenter, camera } = presenterInScene()
    const compilation = compiler.compile(presenter, presenter.material)
    const queued = compiler.holding()
    await finish(compiler, compilation, scene, camera)
    const built = compiler.holding()
    compiler.adopt(presenter, compilation)
    expect([queued, built, compiler.holding()]).toEqual([1, 1, 0])
  })

  it('holds nothing back for a prewarm, while it builds or after', async () => {
    const compiler = createSurfaceCompiler(stubRenderer([]), () => {})
    const { scene, presenter, camera } = presenterInScene()
    const compilation = compiler.prewarm(presenter, presenter.material)
    compiler.start(scene, camera)
    const building = compiler.holding()
    await finish(compiler, compilation, scene, camera)
    expect([building, compiler.holding()]).toEqual([0, 0])
  })

  it('stops counting a presenter compilation once it is released', () => {
    const compiler = createSurfaceCompiler(stubRenderer([]), () => {})
    const { presenter } = presenterInScene()
    const compilation = compiler.compile(presenter, presenter.material)
    compilation.release()
    expect(compiler.holding()).toBe(0)
  })
})

describe('a bundle recorded while it held an object', () => {
  it('counts the object as missing until the bundle records again with no build running', () => {
    const bundle = new BundleGroup()
    const object = new THREE.Mesh(new THREE.PlaneGeometry(), new MeshBasicNodeMaterial())
    bundle.add(object)
    const record: HeldObject = { presenter: false, drawn: null, pending: null, changes: [], churnUntil: 0, seen: 0, bundle: null }
    const heldDraw = rerecordBundles([object], [record], [[object, object.material]], true)
    const buildsRunning = rerecordBundles([object], [record], [], false)
    const versionBefore = bundle.version
    const recorded = rerecordBundles([object], [record], [], true)
    expect([heldDraw, buildsRunning, recorded, bundle.version > versionBefore]).toEqual([0, 1, 0, true])
  })
})

describe('what a canvas reports missing', () => {
  it('keeps a scene\'s held object counted after a second scene draws to the screen', () => {
    const { renderer } = gatedRenderer()
    const compiler = createSurfaceCompiler(renderer, () => {})
    const camera = new THREE.PerspectiveCamera()
    const scene = new THREE.Scene()
    scene.add(new THREE.Mesh(new THREE.PlaneGeometry(), new MeshBasicNodeMaterial()))
    drawn(compiler, scene, camera)
    drawn(compiler, new THREE.Scene(), camera)
    expect(compiler.holding()).toBe(1)
  })

  it('counts an object replayed from a stale bundle, and asks for the draw that records it when the last build ends', async () => {
    const { renderer, settle } = gatedRenderer()
    const invalidate = vi.fn()
    const compiler = createSurfaceCompiler(renderer, invalidate)
    const camera = new THREE.PerspectiveCamera()
    const scene = new THREE.Scene()
    const bundle = new BundleGroup()
    bundle.add(new THREE.Mesh(new THREE.PlaneGeometry(), new MeshBasicNodeMaterial()))
    const prewarmed = new THREE.Mesh(new THREE.PlaneGeometry(), new MeshStandardNodeMaterial())
    prewarmed.layers.set(7)
    scene.add(bundle, prewarmed)
    drawn(compiler, scene, camera)
    compiler.prewarm(prewarmed, prewarmed.material)
    drawn(compiler, scene, camera)
    await settle('MeshBasicNodeMaterial')
    drawn(compiler, scene, camera)
    const replayed = compiler.holding()
    await settle('MeshStandardNodeMaterial')
    drawn(compiler, scene, camera)
    invalidate.mockClear()
    await settle('MeshStandardNodeMaterial')
    const asked = invalidate.mock.calls.length > 0
    const versionBefore = bundle.version
    drawn(compiler, scene, camera)
    expect([replayed, asked, bundle.version > versionBefore, compiler.holding()]).toEqual([1, true, true, 0])
  })

  it('holds a churning object back while a build of its pipeline runs, and counts it', async () => {
    const { renderer, settle } = gatedRenderer()
    const compiler = createSurfaceCompiler(renderer, () => {})
    const camera = new THREE.PerspectiveCamera()
    const scene = new THREE.Scene()
    const basic = new MeshBasicNodeMaterial()
    const churning = new THREE.Mesh<THREE.BufferGeometry, THREE.Material>(new THREE.PlaneGeometry(), basic)
    const prewarmed = new THREE.Mesh(new THREE.PlaneGeometry(), new MeshStandardNodeMaterial())
    prewarmed.layers.set(7)
    scene.add(churning, prewarmed)
    drawn(compiler, scene, camera)
    await settle('MeshBasicNodeMaterial')
    drawn(compiler, scene, camera)
    basic.needsUpdate = true
    drawn(compiler, scene, camera)
    compiler.prewarm(prewarmed, prewarmed.material)
    drawn(compiler, scene, camera)
    const standard = new MeshStandardNodeMaterial()
    churning.material = standard
    compiler.start(scene, camera)
    const restore = compiler.hold(scene, camera)
    const drawnWhileBuilding = churning.material
    restore()
    const heldWhileBuilding = compiler.holding()
    await settle('MeshStandardNodeMaterial')
    const restoreAfter = compiler.hold(scene, camera)
    const drawnAfter = churning.material
    restoreAfter()
    expect([drawnWhileBuilding === standard, heldWhileBuilding, drawnAfter === standard, compiler.holding()]).toEqual([false, 1, true, 0])
  })

  it('records a presenter\'s bundle again once the presenter is adopted', async () => {
    const compiler = createSurfaceCompiler(stubRenderer([]), () => {})
    const camera = new THREE.PerspectiveCamera()
    const scene = new THREE.Scene()
    const bundle = new BundleGroup()
    const presenter = new THREE.Mesh(new THREE.PlaneGeometry(), new MeshBasicNodeMaterial())
    presenter.visible = false
    bundle.add(presenter)
    scene.add(bundle)
    const compilation = compiler.compile(presenter, presenter.material)
    await finish(compiler, compilation, scene, camera)
    drawn(compiler, scene, camera)
    const recordedWithout = bundle.version
    presenter.visible = true
    compiler.adopt(presenter, compilation)
    drawn(compiler, scene, camera)
    expect([bundle.version > recordedWithout, compiler.holding()]).toEqual([true, 0])
  })

  it('records a bundle again when an object whose look is built joins it', async () => {
    const { renderer, settle } = gatedRenderer()
    const compiler = createSurfaceCompiler(renderer, () => {})
    const camera = new THREE.PerspectiveCamera()
    const scene = new THREE.Scene()
    const bundle = new BundleGroup()
    bundle.add(new THREE.Mesh(new THREE.PlaneGeometry(), new MeshBasicNodeMaterial()))
    scene.add(bundle)
    drawn(compiler, scene, camera)
    await settle('MeshBasicNodeMaterial')
    drawn(compiler, scene, camera)
    drawn(compiler, scene, camera)
    const recordedWithout = bundle.version
    const joining = new THREE.Mesh(new THREE.PlaneGeometry(), new MeshBasicNodeMaterial())
    bundle.add(joining)
    const restore = compiler.hold(scene, camera)
    const drawnWith = joining.material
    restore()
    const replayedWithout = compiler.holding()
    await settle('MeshBasicNodeMaterial')
    drawn(compiler, scene, camera)
    expect([drawnWith === joining.material, replayedWithout, bundle.version > recordedWithout, compiler.holding()]).toEqual([true, 1, true, 0])
  })

  it('asks for no draw once disposed', async () => {
    const { renderer, settle } = gatedRenderer()
    const invalidate = vi.fn()
    const compiler = createSurfaceCompiler(renderer, invalidate)
    const camera = new THREE.PerspectiveCamera()
    const scene = new THREE.Scene()
    scene.add(new THREE.Mesh(new THREE.PlaneGeometry(), new MeshBasicNodeMaterial()))
    drawn(compiler, scene, camera)
    compiler.dispose()
    invalidate.mockClear()
    await settle('MeshBasicNodeMaterial')
    expect([invalidate.mock.calls.length, compiler.holding()]).toEqual([0, 0])
  })
})
