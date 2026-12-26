// @vitest-environment happy-dom
import { act, createElement as h } from 'react'
import { createRoot, extend, unmountComponentAtNode } from '@react-three/fiber'
import * as THREE from 'three'
import { uniform } from 'three/tsl'
import { WebGPURenderer } from 'three/webgpu'
import { afterEach, expect, it } from 'vitest'
import { FinishStandIn } from './finishLoader'
import { SurfaceMaterialContext, type SurfaceMaterialValue } from './surfaceContext'
import { authoredMaterials, withholdMeshLandings, type MeshLanding } from './surfaceMeshLanding'
import type { SurfaceFinish } from './surfaceFinish'

extend({ Mesh: THREE.Mesh })
Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true)

const canvases: HTMLCanvasElement[] = []

afterEach(async () => {
  for (const canvas of canvases.splice(0)) await act(async () => unmountComponentAtNode(canvas))
})

class IdleRenderer extends WebGPURenderer {
  override render() {}
  override setSize() {
    return this
  }
  override setPixelRatio() {}
}

function slotFor(finish: SurfaceFinish, transparent: boolean) {
  const counts = { holds: 0, failures: 0 }
  const counter = (key: keyof typeof counts) => () => {
    counts[key]++
    return () => void counts[key]--
  }
  const slot: SurfaceMaterialValue = {
    radii: uniform(new THREE.Vector4()),
    size: uniform(new THREE.Vector2(100, 100)),
    carried: uniform(0),
    transparent,
    beforeDraw: () => () => {},
    hold: counter('holds'),
    holdDraw: () => () => {},
    drawsColor: () => false,
    flat: true,
    holdLanding: () => () => {},
    fail: counter('failures'),
    facesCamera: true,
    finish,
  }
  return { slot, counts }
}

async function mountStandIn(slot: SurfaceMaterialValue, failed: boolean): Promise<THREE.Mesh> {
  const canvas = document.createElement('canvas')
  document.body.append(canvas)
  canvases.push(canvas)
  const root = createRoot(canvas)
  await act(async () => {
    await root.configure({ gl: new IdleRenderer({ canvas }), frameloop: 'never', size: { width: 100, height: 100, top: 0, left: 0 } })
  })
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2))
  await act(async () => {
    root.render(h('primitive', { object: mesh }, h(SurfaceMaterialContext, { value: slot }, h(FinishStandIn, { finish: undefined, failed }))))
  })
  return mesh
}

function landingOf(mesh: THREE.Mesh, writesColor: boolean): MeshLanding {
  const pageBox = document.createElement('div')
  pageBox.getBoundingClientRect = () => DOMRect.fromRect({ x: 0, y: 0, width: 100, height: 100 })
  return { mesh: () => mesh, surface: {}, lifting: () => true, writesColor: () => writesColor, failed: () => false, pageBox: () => pageBox, withheld: false, drawWriteFree: false, waitSince: null }
}

it('holds the compile of a Surface whose finish code is loading, and reports one whose code failed', async () => {
  const loading = slotFor({ color: '#ffffff' }, false)
  await mountStandIn(loading.slot, false)
  expect(loading.counts).toEqual({ holds: 1, failures: 0 })
  const failed = slotFor({ color: '#ffffff' }, false)
  await mountStandIn(failed.slot, true)
  expect(failed.counts).toEqual({ holds: 1, failures: 1 })
})

it('ranks a glass Surface whose finish code is loading where its finish will draw', async () => {
  const { slot, counts } = slotFor({ color: '#ffffff', transmission: { amount: 0.9, thickness: 8, dispersion: 0 } }, false)
  const front = await mountStandIn(slot, false)
  expect(counts.holds).toBe(1)

  const scene = new THREE.Scene()
  const back = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false }))
  front.renderOrder = 1
  scene.add(back, front)
  scene.updateMatrixWorld()
  const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 100)
  camera.position.z = 5
  camera.updateMatrixWorld()
  const canvas = document.createElement('canvas')
  canvas.getBoundingClientRect = () => DOMRect.fromRect({ x: 0, y: 0, width: 100, height: 100 })
  const landings = [landingOf(back, true), landingOf(front, false)]
  withholdMeshLandings(landings, [], scene, camera, canvas, 0, authoredMaterials(landings))
  expect(landings[0]?.withheld).toBe(true)
})
