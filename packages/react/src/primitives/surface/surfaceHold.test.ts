import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as THREE from 'three'
import { BundleGroup, MeshBasicNodeMaterial, MeshStandardNodeMaterial } from 'three/webgpu'
import { createSurfaceCompiler } from './surfaceCompile'
import { drawn, finish, gatedRenderer, heldBuildsRenderer, plane, sceneWith, stubRenderer } from './surfaceCompileTestDoubles'
import { createBuiltLooks, createBundleRecordings, type HeldObject, type Look } from './surfaceHold'

const look = (keys: readonly string[]): Look => ({ key: keys.join(), objectStateKey: '', isReused: false, signature: '', materials: [new THREE.MeshBasicMaterial()], bothSides: new Map(), keys, built: false, batch: new Set(), canStandIn: true })

describe('createBuiltLooks', () => {
  it('counts a finished look until it is released', () => {
    const looks = createBuiltLooks()
    const kept = look(['a', 'b'])
    looks.add(kept)
    expect(looks.has(['a', 'b'])).toBe(true)
    looks.release(kept)
    expect(looks.has(['a'])).toBe(false)
  })

  it('does not count a look released before its builds finished', () => {
    const looks = createBuiltLooks()
    const released = look(['a'])
    looks.release(released)
    looks.add(released)
    expect(looks.has(['a'])).toBe(false)
  })
})

describe('a held object\'s last look', () => {
  beforeEach(() => {
    vi.spyOn(performance, 'now').mockReturnValue(0)
  })
  afterEach(() => {
    vi.restoreAllMocks()
  })

  const sided = (side: THREE.Side) => new MeshBasicNodeMaterial({ transparent: true, side })

  it.each([
    ['both sides of a double-sided look', THREE.DoubleSide, THREE.DoubleSide],
    ['both sides when the next look is single-sided', THREE.DoubleSide, THREE.FrontSide],
    ['only the front of a look built for it', THREE.FrontSide, THREE.DoubleSide],
  ])('draws %s', async (_, before, after) => {
    const { renderer, finishStarted } = heldBuildsRenderer()
    const compiler = createSurfaceCompiler(renderer, () => {})
    const camera = new THREE.PerspectiveCamera()
    const object = plane(sided(before))
    const scene = sceneWith(null, object)
    for (let build = 0; build < 4; build++) {
      drawn(compiler, scene, camera)
      await finishStarted()
    }
    const next = sided(after)
    next.fog = false
    object.material = next
    const heldDraw = () => {
      const restore = compiler.hold(scene, camera)
      const drawnWith = object.material
      restore()
      return drawnWith
    }
    const first = heldDraw()
    expect(first).not.toBe(next)
    expect(first.side).toBe(before)
    const builds = vi.spyOn(renderer, 'compileAsync')
    expect(heldDraw()).toBe(first)
    expect(first.side).toBe(before)
    expect(builds).not.toHaveBeenCalled()
  })

  it('leaves the sides its unfinished builds still read', async () => {
    const { renderer, finishStarted } = heldBuildsRenderer()
    const compiler = createSurfaceCompiler(renderer, () => {})
    const camera = new THREE.PerspectiveCamera()
    const scene = sceneWith(null, plane(sided(THREE.DoubleSide)))
    for (let build = 0; build < 4; build++) {
      drawn(compiler, scene, camera)
      await finishStarted()
    }
    const builds = vi.spyOn(renderer, 'compileAsync')
    const object = plane(sided(THREE.DoubleSide))
    scene.add(object)
    drawn(compiler, scene, camera)
    const building = builds.mock.calls.map(([standIn]) => standIn).filter((standIn) => standIn instanceof THREE.Mesh)
    const sides = () => building.map(({ material }) => material.side)
    expect(sides()).toEqual([THREE.BackSide, THREE.FrontSide])
    const next = sided(THREE.FrontSide)
    next.fog = false
    object.material = next
    const restore = compiler.hold(scene, camera)
    expect(object.material.side).toBe(THREE.DoubleSide)
    restore()
    expect(sides()).toEqual([THREE.BackSide, THREE.FrontSide])
  })
})

describe('a bundle\'s recording', () => {
  it('counts the object as missing until the bundle records again with no build running', () => {
    const bundle = new BundleGroup()
    const object = new THREE.Mesh(new THREE.PlaneGeometry(), new MeshBasicNodeMaterial())
    bundle.add(object)
    const record: HeldObject = { presenter: false, drawn: null, pending: null, pendingAsked: 0, waitingSince: null, seen: 0, frame: 0, showsLook: false, bundle: null }
    const rerecordBundles = createBundleRecordings()
    const camera = new THREE.PerspectiveCamera()
    const heldDraw = rerecordBundles(camera, [object], [record], [[object, object.material]], true)
    const buildsRunning = rerecordBundles(camera, [object], [record], [], false)
    const versionBefore = bundle.version
    const recorded = rerecordBundles(camera, [object], [record], [], true)
    expect([heldDraw, buildsRunning, recorded, bundle.version > versionBefore]).toEqual([0, 1, 0, true])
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

  it('records a bundle again when an object drawn outside it moves into it', async () => {
    const { renderer, settle } = gatedRenderer()
    const compiler = createSurfaceCompiler(renderer, () => {})
    const camera = new THREE.PerspectiveCamera()
    const scene = new THREE.Scene()
    const bundle = new BundleGroup()
    bundle.add(new THREE.Mesh(new THREE.PlaneGeometry(), new MeshBasicNodeMaterial()))
    const moving = new THREE.Mesh(new THREE.PlaneGeometry(), new MeshBasicNodeMaterial())
    scene.add(bundle, moving)
    drawn(compiler, scene, camera)
    await settle('MeshBasicNodeMaterial')
    drawn(compiler, scene, camera)
    drawn(compiler, scene, camera)
    const recordedWithout = bundle.version
    bundle.add(moving)
    drawn(compiler, scene, camera)
    drawn(compiler, scene, camera)
    expect([bundle.version > recordedWithout, compiler.holding()]).toEqual([true, 0])
  })

  it('records a bundle again when an object it recorded without is shown again', async () => {
    const { renderer, settle } = gatedRenderer()
    const compiler = createSurfaceCompiler(renderer, () => {})
    const camera = new THREE.PerspectiveCamera()
    const scene = new THREE.Scene()
    const bundle = new BundleGroup()
    const shown = new THREE.Mesh(new THREE.PlaneGeometry(), new MeshBasicNodeMaterial())
    bundle.add(new THREE.Mesh(new THREE.PlaneGeometry(), new MeshBasicNodeMaterial()), shown)
    scene.add(bundle)
    drawn(compiler, scene, camera)
    await settle('MeshBasicNodeMaterial')
    drawn(compiler, scene, camera)
    drawn(compiler, scene, camera)
    shown.visible = false
    bundle.needsUpdate = true
    drawn(compiler, scene, camera)
    const recordedWithout = bundle.version
    shown.visible = true
    drawn(compiler, scene, camera)
    drawn(compiler, scene, camera)
    expect([bundle.version > recordedWithout, compiler.holding()]).toEqual([true, 0])
  })

  it('stops recording a bundle again once two cameras that draw different objects of it have each drawn', async () => {
    const { renderer, settle } = gatedRenderer()
    const compiler = createSurfaceCompiler(renderer, () => {})
    const scene = new THREE.Scene()
    const bundle = new BundleGroup()
    const onSecondLayer = new THREE.Mesh(new THREE.PlaneGeometry(), new MeshBasicNodeMaterial())
    onSecondLayer.layers.set(1)
    bundle.add(new THREE.Mesh(new THREE.PlaneGeometry(), new MeshBasicNodeMaterial()), onSecondLayer)
    scene.add(bundle)
    const first = new THREE.PerspectiveCamera()
    const second = new THREE.PerspectiveCamera()
    second.layers.set(1)
    const drawnByBoth = () => {
      drawn(compiler, scene, first)
      drawn(compiler, scene, second)
    }
    drawnByBoth()
    await settle('MeshBasicNodeMaterial')
    drawnByBoth()
    drawnByBoth()
    const settledVersion = bundle.version
    drawnByBoth()
    drawnByBoth()
    expect([bundle.version, compiler.holding()]).toEqual([settledVersion, 0])
  })
})
