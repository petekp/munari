// Environment bake, lobes — what a baked environment returns for a direction
// and a roughness, read as a material reads it.
//
// The scene is one color on every side but two brighter discs, so
// environmentBakeVerdicts.mjs can sample the lobe it should hold without a
// renderer. Each reading is one pixel of a half-float strip. The same readings
// of three's own bake show that the check can fail: three blurs its levels too
// little (environmentLevels.ts). There are 48 directions at each of 12
// roughnesses at a face size of 256, and at 32 only those from 0.21 up.
//
// Ownership: this module records; run.mjs judges.

import * as THREE from 'three'
import { MeshBasicNodeMaterial, NodeMaterial, PMREMGenerator, QuadMesh, type WebGPURenderer } from 'three/webgpu'
import { float, ivec2, pmremTexture, positionWorld, screenCoordinate, select, textureLoad, vec3, vec4 } from 'three/tsl'
import { bakeEnvironment } from '@petepetrash/munari/advanced'
import type { EnvironmentBakeRecord } from './environmentBakeHarness'
import { LOBE_SCENE, lobeReadings, SMALL_DISC, WIDE_DISC } from './lobeTruth.mjs'

function discScene(): THREE.Scene {
  const material = new MeshBasicNodeMaterial({ side: THREE.BackSide })
  const within = ({ axis, radius }: typeof WIDE_DISC) => positionWorld.normalize().dot(vec3(...axis)).greaterThan(Math.cos(radius))
  material.colorNode = vec3(select(within(WIDE_DISC).or(within(SMALL_DISC)), float(LOBE_SCENE.inside), float(LOBE_SCENE.outside)))
  const scene = new THREE.Scene()
  scene.add(new THREE.Mesh(new THREE.SphereGeometry(50, 64, 32), material))
  return scene
}

/** What `environment`, an atlas of `faceSize`, returns for each of `lobeReadings`, in their order. */
async function readLobes(renderer: WebGPURenderer, environment: THREE.Texture, faceSize: number): Promise<number[]> {
  const readings = lobeReadings(faceSize)
  const data = new Float32Array(readings.flatMap(({ direction, roughness }) => [...direction, roughness]))
  const input = new THREE.DataTexture(data, readings.length, 1, THREE.RGBAFormat, THREE.FloatType)
  input.needsUpdate = true
  const reading = textureLoad(input, ivec2(screenCoordinate.x.toInt(), 0))
  const material = new NodeMaterial()
  material.fragmentNode = vec4(pmremTexture(environment, reading.xyz, reading.w), 1)
  const target = new THREE.RenderTarget(readings.length, 1, { type: THREE.HalfFloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter })
  renderer.setRenderTarget(target)
  new QuadMesh(material).render(renderer)
  renderer.setRenderTarget(null)
  const pixels = await renderer.readRenderTargetPixelsAsync(target, 0, 0, readings.length, 1)
  target.dispose()
  material.dispose()
  input.dispose()
  return readings.map((_, index) => THREE.DataUtils.fromHalfFloat(pixels[index * 4] ?? 0))
}

/** Records what the bake and three's own return for each reading, at two face sizes. */
export async function recordLobes(record: EnvironmentBakeRecord, renderer: WebGPURenderer) {
  for (const faceSize of [32, 256] as const) {
    const generator = new PMREMGenerator(renderer)
    const own = generator.fromScene(discScene(), 0, 0.1, 100, { size: faceSize })
    const baked = await bakeEnvironment(renderer, { kind: 'scene', scene: discScene() }, { faceSize })
    record.events.push({ k: 'lobes', faceSize, bake: JSON.stringify(await readLobes(renderer, baked.texture, faceSize)), three: JSON.stringify(await readLobes(renderer, own.texture, faceSize)) })
    generator.dispose()
    own.dispose()
    baked.dispose()
  }
}
