// Stress materials (three.js) own renderer — the pipeline-build checks on a
// renderer SurfaceCanvas does not own.
//
// Ownership: it builds a private renderer and scenes, reports four checks
// through the harness, and disposes everything.

import * as THREE from 'three'
import { prebuildPipelines, waitForDrawPipelines } from '@petepetrash/munari/advanced'
import { positionLocal, vec3 } from 'three/tsl'
import { MeshBasicNodeMaterial, WebGPURenderer } from 'three/webgpu'
import { nextFrame, type StressSectionProps } from './stressHarness'
import { COLD_MESHES, PIPELINE_LIMIT_MS, PRIVATE_SIZE } from './stressMaterialsThreeConstants'
import { countBlockingBuilds, pipelineDevice } from './stressMaterialsThreeReads'

export function coldScene(seed: number): THREE.Scene {
  const scene = new THREE.Scene()
  for (let index = 0; index < COLD_MESHES; index++) {
    const material = new MeshBasicNodeMaterial()
    const rate = seed * 10 + index + 1
    material.colorNode = vec3(positionLocal.x.mul(rate).sin().abs(), positionLocal.y.mul(rate + 0.5).cos().abs(), 0.25)
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), material)
    mesh.position.x = index * 0.1
    scene.add(mesh)
  }
  return scene
}

export function disposeScene(scene: THREE.Scene): void {
  scene.traverse((object) => {
    if (!(object instanceof THREE.Mesh)) return
    object.geometry.dispose()
    const materials: THREE.Material[] = Array.isArray(object.material) ? object.material : [object.material]
    for (const material of materials) material.dispose()
  })
}

export async function checkOwnRenderer(ctx: StressSectionProps['ctx'], unbuiltChecks: readonly string[]): Promise<void> {
  const renderer = new WebGPURenderer({ antialias: false })
  renderer.setPixelRatio(1)
  renderer.setSize(PRIVATE_SIZE, PRIVATE_SIZE, false)
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 10)
  camera.position.z = 2
  const cold = coldScene(1)
  const built = coldScene(2)
  const waited = coldScene(3)
  const empty = new THREE.Scene()
  try {
    await renderer.init()
    const device = pipelineDevice(renderer)
    const render = renderer.render
    const clear = renderer.clear
    if (!device) {
      const detail = 'WebGL 2 fallback: nothing is built ahead (decisions.md #81)'
      for (const name of unbuiltChecks) ctx.check(name, true, detail)
      return
    }
    renderer.render(empty, camera)
    await nextFrame()

    const stopCold = countBlockingBuilds(device)
    renderer.render(cold, camera)
    const coldBuilds = stopCold()
    const coldCalls = coldBuilds.calls
    ctx.check('a cold draw is seen making a blocking pipeline build', coldCalls > 0,
      coldCalls > 0 ? `${coldCalls} blocking builds in a draw of ${COLD_MESHES} cold materials` : 'a cold draw made no blocking build, so the counter proves nothing')

    await prebuildPipelines(renderer, () => renderer.render(built, camera))
    const stopBuilt = countBlockingBuilds(device)
    renderer.render(built, camera)
    const builtCalls = stopBuilt().calls
    ctx.check('a draw after prebuildPipelines builds no pipeline with the blocking call', builtCalls === 0,
      `${builtCalls} blocking builds in the draw after the prebuild, against ${coldCalls} in a cold draw`)

    const wait = waitForDrawPipelines(renderer, () => {})
    const stopWaited = countBlockingBuilds(device)
    let skipped = 0
    let drew = false
    const deadline = performance.now() + PIPELINE_LIMIT_MS
    while (!drew && performance.now() < deadline && !ctx.signal.aborted) {
      drew = wait.draw(() => renderer.render(waited, camera))
      if (!drew) {
        skipped++
        await nextFrame()
      }
    }
    const waitedCalls = stopWaited().calls
    wait.dispose()
    ctx.check('waitForDrawPipelines skips draws until the build ends, with no blocking build', drew && skipped > 0 && waitedCalls === 0,
      `${skipped} skipped draws before the scene drew${drew ? '' : ' (never drew)'}; ${waitedCalls} blocking builds`)

    ctx.check('prebuildPipelines and waitForDrawPipelines leave the renderer\'s render as they found it',
      renderer.render === render && renderer.clear === clear,
      renderer.render === render && renderer.clear === clear ? 'render and clear are the originals' : 'render or clear was left replaced')
  } finally {
    renderer.dispose()
    for (const scene of [cold, built, waited]) disposeScene(scene)
  }
}
