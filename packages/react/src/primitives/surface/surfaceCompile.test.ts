import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as THREE from 'three'
import { MeshBasicNodeMaterial, MeshStandardNodeMaterial } from 'three/webgpu'
import { createSurfaceCompiler } from './surfaceCompile'
import { drawn, drawnFrame, finish, gatedRenderer, heldBuildsRenderer, plane, sceneWith, stubRenderer } from './surfaceCompileTestDoubles'

beforeEach(() => {
  vi.stubGlobal('reportError', (error: Error) => { throw error })
})

afterEach(() => {
  vi.unstubAllGlobals()
})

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

  it('holds a churning object back while a prewarm crossing builds its pipeline, and counts it', async () => {
    const { renderer, finishStarted } = heldBuildsRenderer()
    const compiler = createSurfaceCompiler(renderer, () => {})
    const camera = new THREE.PerspectiveCamera()
    const scene = new THREE.Scene()
    const presenter = new THREE.Mesh(new THREE.PlaneGeometry(), new MeshBasicNodeMaterial())
    presenter.visible = false
    const standard = new MeshStandardNodeMaterial()
    const churning = new THREE.Mesh<THREE.BufferGeometry, THREE.Material>(new THREE.PlaneGeometry(), standard)
    scene.add(presenter, churning)
    compiler.prewarm(presenter, presenter.material)
    drawn(compiler, scene, camera)
    await finishStarted()
    drawn(compiler, scene, camera)
    standard.needsUpdate = true
    drawn(compiler, scene, camera)
    const basic = new MeshBasicNodeMaterial()
    churning.material = basic
    compiler.start(scene, camera)
    const restore = compiler.hold(scene, camera)
    const drawnWhileCrossing = churning.material
    restore()
    const heldWhileCrossing = compiler.holding()
    await finishStarted()
    const restoreAfter = compiler.hold(scene, camera)
    const drawnAfter = churning.material
    restoreAfter()
    expect([drawnWhileCrossing === basic, heldWhileCrossing, drawnAfter === basic, compiler.holding()]).toEqual([false, 1, true, 0])
  })

  it('holds a churning presenter back while a build of its look under its other write flags runs', async () => {
    const { renderer, finishStarted } = heldBuildsRenderer()
    const compiler = createSurfaceCompiler(renderer, () => {})
    const camera = new THREE.PerspectiveCamera()
    const scene = new THREE.Scene()
    const standard = new MeshStandardNodeMaterial()
    const presenter = new THREE.Mesh<THREE.BufferGeometry, THREE.Material>(new THREE.PlaneGeometry(), standard)
    const prewarmed = new THREE.Mesh(new THREE.PlaneGeometry(), new MeshBasicNodeMaterial())
    presenter.visible = false
    prewarmed.visible = false
    scene.add(presenter, prewarmed)
    const compilation = compiler.compile(presenter, standard)
    let compiled = false
    void compilation.ready.then(() => {
      compiled = true
    })
    for (let draw = 0; draw < 10 && !compiled; draw++) {
      drawn(compiler, scene, camera)
      await finishStarted()
    }
    presenter.visible = true
    compiler.adopt(presenter, compilation)
    drawn(compiler, scene, camera)
    standard.needsUpdate = true
    drawn(compiler, scene, camera)
    standard.needsUpdate = true
    drawn(compiler, scene, camera)
    compiler.prewarm(prewarmed, prewarmed.material)
    drawn(compiler, scene, camera)
    await finishStarted((material) => material.colorWrite)
    const basic = new MeshBasicNodeMaterial()
    presenter.material = basic
    compiler.start(scene, camera)
    const restore = compiler.hold(scene, camera)
    const drawnWhileBuilding = presenter.material
    restore()
    const heldWhileBuilding = compiler.holding()
    await finishStarted()
    const restoreAfter = compiler.hold(scene, camera)
    const drawnAfter = presenter.material
    restoreAfter()
    expect([compiled, drawnWhileBuilding === basic, heldWhileBuilding, drawnAfter === basic, compiler.holding()]).toEqual([true, false, 1, true, 0])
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

describe('a scene\'s held state', () => {
  it('rolls a scene back to its own environment when another scene drew after it', async () => {
    const { renderer, settle } = gatedRenderer()
    const compiler = createSurfaceCompiler(renderer, () => {})
    const camera = new THREE.PerspectiveCamera()
    const before = new THREE.Texture()
    const scene = sceneWith(before, plane())
    const hud = sceneWith(null, plane())
    drawnFrame(compiler, camera, scene, hud)
    await settle('MeshBasicNodeMaterial')
    drawnFrame(compiler, camera, scene, hud)
    scene.environment = new THREE.Texture()
    compiler.start(scene, camera)
    const restore = compiler.hold(scene, camera)
    const drawnUnder = scene.environment
    restore()
    expect(drawnUnder).toBe(before)
  })
})

describe('what the compiler tells an environment claim', () => {
  it('reports a scene as having drawn objects only after a draw that included one, and keeps it past the scene being forgotten', () => {
    const compiler = createSurfaceCompiler(stubRenderer([]), () => {})
    const camera = new THREE.PerspectiveCamera()
    const lit = sceneWith(null, new THREE.AmbientLight())
    const scene = sceneWith(null, plane())
    expect(compiler.drewObjects(scene)).toBe(false)
    drawnFrame(compiler, camera, lit, scene)
    expect(compiler.drewObjects(lit)).toBe(false)
    expect(compiler.drewObjects(scene)).toBe(true)
    compiler.dispose()
    expect(compiler.drewObjects(scene)).toBe(true)
  })

  it('reports the environment a screen draw was held against, which stays the old one until the new looks are built', async () => {
    const { renderer, settle } = gatedRenderer()
    const compiler = createSurfaceCompiler(renderer, () => {})
    const camera = new THREE.PerspectiveCamera()
    const before = new THREE.Texture()
    const scene = sceneWith(before, plane(new MeshStandardNodeMaterial()))
    expect(compiler.heldEnvironment(scene)).toBeUndefined()
    drawnFrame(compiler, camera, scene)
    await settle('MeshStandardNodeMaterial')
    drawnFrame(compiler, camera, scene)
    expect(compiler.heldEnvironment(scene)).toBe(before)
    const after = new THREE.Texture()
    scene.environment = after
    drawnFrame(compiler, camera, scene)
    expect(compiler.heldEnvironment(scene)).toBe(before)
    await settle('MeshStandardNodeMaterial')
    drawnFrame(compiler, camera, scene)
    expect(compiler.heldEnvironment(scene)).toBe(after)
  })
})
