import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as THREE from 'three'
import { BundleGroup, MeshBasicNodeMaterial, MeshStandardNodeMaterial } from 'three/webgpu'
import { createSurfaceCompiler, installSurfaceCompiler, releaseWhenUndrawn } from './surfaceCompile'
import { drawnFrame, gatedRenderer, plane, sceneWith, stubRenderer } from './surfaceCompileTestDoubles'

beforeEach(() => {
  vi.stubGlobal('reportError', (error: Error) => { throw error })
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('a released texture', () => {
  it('stays while a scene draws rolled back to it, and is freed at the end of the first frame drawn under the new one', async () => {
    const { renderer, settle } = gatedRenderer()
    const compiler = createSurfaceCompiler(renderer, () => {})
    const camera = new THREE.PerspectiveCamera()
    const released = new THREE.Texture()
    const scene = sceneWith(released, plane())
    drawnFrame(compiler, camera, scene)
    await settle('MeshBasicNodeMaterial')
    drawnFrame(compiler, camera, scene)
    scene.environment = new THREE.Texture()
    const free = vi.fn()
    compiler.releaseTexture({ texture: released, free })
    drawnFrame(compiler, camera, scene)
    const freedWhileRolledBack = free.mock.calls.length
    await settle('MeshBasicNodeMaterial')
    drawnFrame(compiler, camera, scene)
    expect([freedWhileRolledBack, free.mock.calls.length]).toEqual([0, 1])
  })

  it('asks an idle canvas for a frame, and is freed when that frame does not draw the scene that showed it', async () => {
    const { renderer, settle } = gatedRenderer()
    const invalidate = vi.fn()
    const compiler = createSurfaceCompiler(renderer, invalidate)
    const camera = new THREE.PerspectiveCamera()
    const released = new THREE.Texture()
    const scene = sceneWith(released, plane())
    const other = sceneWith(null)
    drawnFrame(compiler, camera, scene)
    await settle('MeshBasicNodeMaterial')
    drawnFrame(compiler, camera, scene)
    scene.environment = null
    invalidate.mockClear()
    const free = vi.fn()
    compiler.releaseTexture({ texture: released, free })
    const asked = invalidate.mock.calls.length > 0
    drawnFrame(compiler, camera, other)
    expect([asked, free.mock.calls.length]).toEqual([true, 1])
  })

  it('stays while a look that samples it stands in for its object, and is freed once the replacement is built', async () => {
    const { renderer, settle } = gatedRenderer()
    const compiler = createSurfaceCompiler(renderer, () => {})
    const camera = new THREE.PerspectiveCamera()
    const released = new THREE.Texture()
    const object = plane(new MeshBasicNodeMaterial({ map: released }))
    const scene = sceneWith(null, object)
    drawnFrame(compiler, camera, scene)
    await settle('MeshBasicNodeMaterial')
    drawnFrame(compiler, camera, scene)
    object.material = new MeshStandardNodeMaterial()
    const free = vi.fn()
    compiler.releaseTexture({ texture: released, free })
    compiler.start(scene, camera)
    const restore = compiler.hold(scene, camera)
    const standIn = object.material
    restore()
    compiler.frameEnded()
    const freedWhileStandingIn = free.mock.calls.length
    await settle('MeshStandardNodeMaterial')
    drawnFrame(compiler, camera, scene)
    expect([standIn instanceof MeshBasicNodeMaterial && standIn.map === released, freedWhileStandingIn, free.mock.calls.length]).toEqual([true, 0, 1])
  })

  it('is freed while an object not drawn keeps a look that samples it, and that look never stands in again', async () => {
    const { renderer, settle } = gatedRenderer()
    const compiler = createSurfaceCompiler(renderer, () => {})
    const camera = new THREE.PerspectiveCamera()
    const released = new THREE.Texture()
    const object = plane(new MeshBasicNodeMaterial({ map: released }))
    const scene = sceneWith(null, object)
    drawnFrame(compiler, camera, scene)
    await settle('MeshBasicNodeMaterial')
    drawnFrame(compiler, camera, scene)
    object.visible = false
    object.material = new MeshStandardNodeMaterial()
    const free = vi.fn()
    compiler.releaseTexture({ texture: released, free })
    drawnFrame(compiler, camera, scene)
    object.visible = true
    compiler.start(scene, camera)
    const restore = compiler.hold(scene, camera)
    const drawnWith = object.material
    restore()
    expect([free.mock.calls.length, drawnWith.visible]).toEqual([1, false])
  })

  it('stays while a build that lights an object with it runs, in a scene no longer drawn', async () => {
    const { renderer, settle } = gatedRenderer()
    const compiler = createSurfaceCompiler(renderer, () => {})
    const camera = new THREE.PerspectiveCamera()
    const released = new THREE.Texture()
    const scene = sceneWith(released, plane())
    const other = sceneWith(null)
    drawnFrame(compiler, camera, scene)
    scene.environment = null
    const free = vi.fn()
    compiler.releaseTexture({ texture: released, free })
    drawnFrame(compiler, camera, other)
    const freedWhileBuilding = free.mock.calls.length
    await settle('MeshBasicNodeMaterial')
    drawnFrame(compiler, camera, other)
    drawnFrame(compiler, camera, other)
    expect([freedWhileBuilding, free.mock.calls.length]).toEqual([0, 1])
  })

  it('is not freed while a scene still shows it, and warns once in development', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { renderer, settle } = gatedRenderer()
    const compiler = createSurfaceCompiler(renderer, () => {})
    const camera = new THREE.PerspectiveCamera()
    const released = new THREE.Texture()
    const scene = sceneWith(released, plane())
    drawnFrame(compiler, camera, scene)
    await settle('MeshBasicNodeMaterial')
    const free = vi.fn()
    compiler.releaseTexture({ texture: released, free })
    drawnFrame(compiler, camera, scene)
    drawnFrame(compiler, camera, sceneWith(null))
    await vi.waitFor(() => expect(warn).toHaveBeenCalled())
    expect([free.mock.calls.length, warn.mock.calls.length]).toEqual([0, 1])
    warn.mockRestore()
  })

  it('is freed only after every bundle in a drawn scene was told to record again', async () => {
    const { renderer, settle } = gatedRenderer()
    const compiler = createSurfaceCompiler(renderer, () => {})
    const camera = new THREE.PerspectiveCamera()
    const bundle = new BundleGroup()
    bundle.add(plane())
    const scene = sceneWith(null, bundle)
    drawnFrame(compiler, camera, scene)
    await settle('MeshBasicNodeMaterial')
    drawnFrame(compiler, camera, scene)
    const free = vi.fn()
    compiler.releaseTexture({ texture: new THREE.Texture(), free })
    drawnFrame(compiler, camera, scene)
    const freedBeforeRecording = free.mock.calls.length
    const versionBefore = bundle.version
    drawnFrame(compiler, camera, scene)
    expect([freedBeforeRecording, bundle.version > versionBefore, free.mock.calls.length]).toEqual([0, true, 1])
  })

  it('records a bundle again when its object switches back to an environment whose look is already built', async () => {
    const { renderer, settle } = gatedRenderer()
    const compiler = createSurfaceCompiler(renderer, () => {})
    const camera = new THREE.PerspectiveCamera()
    const first = new THREE.Texture()
    const bundle = new BundleGroup()
    bundle.add(plane())
    const scene = sceneWith(first, bundle)
    const keepsFirstBuilt = sceneWith(first, plane())
    drawnFrame(compiler, camera, scene, keepsFirstBuilt)
    await settle('MeshBasicNodeMaterial')
    drawnFrame(compiler, camera, scene, keepsFirstBuilt)
    scene.environment = new THREE.Texture()
    drawnFrame(compiler, camera, scene)
    await settle('MeshBasicNodeMaterial')
    drawnFrame(compiler, camera, scene)
    drawnFrame(compiler, camera, scene)
    scene.environment = first
    const versionBefore = bundle.version
    drawnFrame(compiler, camera, scene)
    await settle('MeshBasicNodeMaterial')
    drawnFrame(compiler, camera, scene)
    expect(bundle.version > versionBefore).toBe(true)
  })
})

describe('releases when the compiler goes', () => {
  it('frees a waiting release once its compiler is uninstalled and none replaces it', async () => {
    const renderer = stubRenderer([])
    const uninstall = installSurfaceCompiler(renderer, createSurfaceCompiler(renderer, () => {}))
    const free = vi.fn()
    releaseWhenUndrawn(renderer, { texture: new THREE.Texture(), free })
    uninstall()
    const freedAtUninstall = free.mock.calls.length
    await Promise.resolve()
    expect([freedAtUninstall, free.mock.calls.length]).toEqual([0, 1])
  })

  it('hands a waiting release to the compiler that replaces the uninstalled one', async () => {
    const renderer = stubRenderer([])
    const uninstall = installSurfaceCompiler(renderer, createSurfaceCompiler(renderer, () => {}))
    const free = vi.fn()
    releaseWhenUndrawn(renderer, { texture: new THREE.Texture(), free })
    uninstall()
    const replacement = createSurfaceCompiler(renderer, () => {})
    installSurfaceCompiler(renderer, replacement)
    await Promise.resolve()
    const freedAtHandover = free.mock.calls.length
    drawnFrame(replacement, new THREE.PerspectiveCamera(), new THREE.Scene())
    expect([freedAtHandover, free.mock.calls.length]).toEqual([0, 1])
  })

  it('frees a release that arrives after the compiler was uninstalled at once', () => {
    const renderer = stubRenderer([])
    installSurfaceCompiler(renderer, createSurfaceCompiler(renderer, () => {}))()
    const free = vi.fn()
    releaseWhenUndrawn(renderer, { texture: new THREE.Texture(), free })
    expect(free).toHaveBeenCalledTimes(1)
  })
})
