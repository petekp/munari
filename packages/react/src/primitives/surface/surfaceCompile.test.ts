import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { BundleGroup, MeshBasicNodeMaterial, WebGPURenderer } from 'three/webgpu'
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
