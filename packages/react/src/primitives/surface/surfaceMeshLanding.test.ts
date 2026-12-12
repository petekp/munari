// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { Group, Mesh, MeshBasicMaterial, PerspectiveCamera, PlaneGeometry, Scene, WebGPUCoordinateSystem, type Material } from 'three'
import type { SurfacePageHold } from './surfaceHostTypes'
import { authoredMaterials, withholdMeshLandings, type AuthoredMaterials, type MeshLanding } from './surfaceMeshLanding'
import type { SurfacePartPublication } from './surfaceSourceRuntime'

function boxed<T extends Element>(element: T, rect = { x: 0, y: 0, width: 100, height: 100 }): T {
  element.getBoundingClientRect = () => DOMRect.fromRect(rect)
  return element
}

function heldPart(rect = { x: 0, y: 0, width: 100, height: 100 }): SurfacePartPublication {
  return { id: 'held', runtime: null, live: false, size: [100, 100], captureRoot: null, pageRoot: boxed(document.createElement('div'), rect) }
}

function card(parent: Scene | Group, writesColor: boolean, renderOrder = 0, material: Material = new MeshBasicMaterial(), pageRect?: { x: number; y: number; width: number; height: number }): Omit<MeshLanding, 'mesh'> & { mesh: () => Mesh } {
  const mesh = new Mesh(new PlaneGeometry(2, 2), material)
  mesh.renderOrder = renderOrder
  parent.add(mesh)
  const pageBox = boxed(document.createElement('div'), pageRect)
  return {
    mesh: () => mesh,
    surface: {},
    lifting: () => true,
    writesColor: () => writesColor,
    failed: () => false,
    pageBox: () => pageBox,
    withheld: false,
    drawWriteFree: false,
    waitSince: null,
  }
}

function stage(canvasRect = { x: 0, y: 0, width: 100, height: 100 }) {
  const scene = new Scene()
  const camera = new PerspectiveCamera(50, 1, 0.1, 100)
  camera.position.z = 5
  camera.updateMatrixWorld()
  const canvas = boxed(document.createElement('canvas'), canvasRect)
  const draw = (landings: MeshLanding[], now: number, drawn: Scene = scene, authored: AuthoredMaterials = authoredMaterials(landings), holds: SurfacePageHold[] = []) => {
    drawn.updateMatrixWorld()
    withholdMeshLandings(landings, holds, drawn, camera, canvas, now, authored)
  }
  const drawWithHolds = (landings: MeshLanding[], holds: SurfacePageHold[], now: number) => draw(landings, now, scene, authoredMaterials(landings), holds)
  return { scene, camera, draw, drawWithHolds }
}

describe('withholdMeshLandings', () => {
  it('holds a Surface below a lift that cannot land yet, and lands it at the 2 s bound', () => {
    const { scene, draw } = stage()
    const below = card(scene, true, 0)
    const above = card(scene, false, 1)
    draw([below, above], 0)
    expect(below.withheld).toBe(true)
    draw([below, above], 2_100)
    expect(below.withheld).toBe(false)
  })

  it('reads no layout for a Surface that lifts alone', () => {
    const { scene, camera } = stage()
    const lone = card(scene, true)
    let reads = 0
    const canvas = document.createElement('canvas')
    canvas.getBoundingClientRect = () => {
      reads++
      return DOMRect.fromRect({ x: 0, y: 0, width: 100, height: 100 })
    }
    scene.updateMatrixWorld()
    withholdMeshLandings([lone], [], scene, camera, canvas, 0, authoredMaterials([lone]))
    expect(reads).toBe(0)
  })

  it('keeps a wait running through a draw of a scene that holds no presenter', () => {
    const { scene, draw } = stage()
    const below = card(scene, true, 0)
    const above = card(scene, false, 1)
    draw([below, above], 0)
    draw([below, above], 1_000, new Scene())
    expect(below).toMatchObject({ withheld: true, waitSince: 0 })
    draw([below, above], 2_100)
    expect(below.withheld).toBe(false)
  })

  it("ranks by a group's renderOrder before a mesh's own", () => {
    const { scene, draw } = stage()
    const drawnFirst = new Group()
    const drawnLast = new Group()
    drawnLast.renderOrder = 1
    scene.add(drawnFirst, drawnLast)
    const below = card(drawnFirst, true, 5)
    const above = card(drawnLast, false, 0)
    draw([below, above], 0)
    expect(below.withheld).toBe(true)
  })

  it('stops withholding a presenter that left the drawn scenes once its bound passes', () => {
    const { scene, draw } = stage()
    const below = card(scene, true, 0)
    const above = card(scene, false, 1)
    draw([below, above], 0)
    draw([below, above], 2_100, new Scene())
    expect(below.withheld).toBe(false)
  })

  it('ranks a depth-writing Surface by depth, and a blended one by draw order', () => {
    const opaque = stage()
    const nearOpaque = card(opaque.scene, false, 0)
    const farOpaque = card(opaque.scene, true, 1)
    farOpaque.mesh().position.z = -1
    opaque.draw([farOpaque, nearOpaque], 0)
    expect(farOpaque.withheld).toBe(true)

    const blended = stage()
    const nearBlended = card(blended.scene, false, 0, new MeshBasicMaterial({ transparent: true, depthWrite: false }))
    const farBlended = card(blended.scene, true, 1, new MeshBasicMaterial({ transparent: true, depthWrite: false }))
    farBlended.mesh().position.z = -1
    blended.draw([farBlended, nearBlended], 0)
    expect(farBlended.withheld).toBe(false)
  })

  it('ranks a presenter the hold swapped out by its own material', () => {
    const { scene, draw } = stage()
    const below = card(scene, true, 1)
    const above = card(scene, false, 0, new MeshBasicMaterial({ transparent: true }))
    const authored = authoredMaterials([below, above])
    above.mesh().material = new MeshBasicMaterial({ visible: false })
    draw([below, above], 0, scene, authored)
    expect(below.withheld).toBe(true)
  })

  it('holds a Surface below a lift that three culls this draw', () => {
    const { scene, draw } = stage()
    const below = card(scene, true, 0)
    const above = card(scene, true, 1)
    above.mesh().position.x = 100
    draw([below, above], 0)
    expect(below.withheld).toBe(true)
  })

  it('holds a Surface below a part whose presenter has not mounted, until the 2 s bound', () => {
    const { scene, drawWithHolds } = stage()
    const below = card(scene, true, 0)
    let parts = [heldPart()]
    const hold: SurfacePageHold = { surface: {}, parts: () => parts }
    drawWithHolds([below], [hold], 0)
    expect(below.withheld).toBe(true)
    drawWithHolds([below], [hold], 2_100)
    expect(below.withheld).toBe(false)
  })

  it('holds a presenter while another part of its Surface has no presenter, though the two do not overlap', () => {
    const { scene, drawWithHolds } = stage({ x: 0, y: 0, width: 800, height: 600 })
    const mounted = card(scene, true, 0)
    const apart = heldPart({ x: 600, y: 400, width: 100, height: 100 })
    drawWithHolds([mounted], [{ surface: mounted.surface, parts: () => [apart] }], 0)
    expect(mounted.withheld).toBe(true)
    drawWithHolds([mounted], [{ surface: {}, parts: () => [apart] }], 0)
    expect(mounted.withheld).toBe(false)
  })

  it('keeps a presenter held for as long as another part of its Surface has no presenter', () => {
    const { scene, drawWithHolds } = stage()
    const mounted = card(scene, true, 0)
    const hold: SurfacePageHold = { surface: mounted.surface, parts: () => [heldPart()] }
    drawWithHolds([mounted], [hold], 0)
    drawWithHolds([mounted], [hold], 5_000)
    expect(mounted).toMatchObject({ withheld: true, waitSince: null })
  })

  it('keeps a presenter that could not land when the pass ran write-free for that draw', () => {
    const { scene, draw } = stage()
    const lone = card(scene, true, 0)
    let ready = false
    const late = { ...card(scene, true, 1), writesColor: () => ready }
    draw([lone, late], 0)
    ready = true
    expect(late).toMatchObject({ withheld: false, drawWriteFree: true })
  })

  it('restarts the wait of every presenter of a Surface while one of them cannot land', () => {
    const { scene, drawWithHolds } = stage()
    const left = card(scene, true, 0)
    let rightReady = true
    const right = { ...card(scene, true, 0), surface: left.surface, writesColor: () => rightReady }
    const hold: SurfacePageHold = { surface: {}, parts: () => [heldPart()] }
    drawWithHolds([left, right], [hold], 0)
    rightReady = false
    drawWithHolds([left, right], [hold], 1_000)
    rightReady = true
    drawWithHolds([left, right], [hold], 2_100)
    expect(left).toMatchObject({ withheld: true, waitSince: 2_100 })
    expect(right.withheld).toBe(true)
  })

  it('ranks by distance from the camera under a reversed depth buffer', () => {
    const { scene, camera, draw } = stage()
    camera.coordinateSystem = WebGPUCoordinateSystem
    camera.updateProjectionMatrix()
    const e = camera.projectionMatrix.elements
    for (let column = 0; column < 4; column++) e[column * 4 + 2] = (e[column * 4 + 3] ?? 0) - (e[column * 4 + 2] ?? 0)
    const far = card(scene, true, 1)
    const near = card(scene, false, 0)
    far.mesh().position.z = -1
    draw([far, near], 0)
    expect(far.withheld).toBe(true)
  })

  it('lets a Surface below land at once over a lift whose material failed', () => {
    const { scene, draw } = stage()
    const below = card(scene, true, 0)
    const failed = { ...card(scene, false, 1), failed: () => true }
    draw([below, failed], 0)
    expect(below.withheld).toBe(false)
  })

  it("ranks blended presenters by three's clip-depth sort, which a reversed depth buffer inverts", () => {
    for (const reversed of [false, true]) {
      const { scene, camera, draw } = stage()
      if (reversed) {
        camera.coordinateSystem = WebGPUCoordinateSystem
        camera.updateProjectionMatrix()
        const e = camera.projectionMatrix.elements
        for (let column = 0; column < 4; column++) e[column * 4 + 2] = (e[column * 4 + 3] ?? 0) - (e[column * 4 + 2] ?? 0)
      }
      const blended = () => new MeshBasicMaterial({ transparent: true, depthWrite: false })
      const near = card(scene, true, 0, blended())
      const far = card(scene, false, 0, blended())
      far.mesh().position.z = -1
      draw([near, far], 0)
      expect(near.withheld).toBe(reversed)
    }
  })

  it('holds a Surface below a lifting presenter whose mesh has not mounted', () => {
    const { scene, draw } = stage()
    const below = card(scene, true, 0)
    const unmounted = { ...card(new Scene(), false), mesh: () => null }
    draw([below, unmounted], 0)
    expect(below.withheld).toBe(true)
  })

  it('ranks intersecting presenters by which center is nearer', () => {
    const { scene, draw } = stage()
    const crossing = card(scene, true, 1)
    const nearer = card(scene, false, 0)
    crossing.mesh().rotation.y = Math.PI / 3
    nearer.mesh().position.z = 0.2
    draw([crossing, nearer], 0)
    expect(crossing.withheld).toBe(true)
    nearer.mesh().position.z = -0.2
    draw([crossing, nearer], 0)
    expect(crossing.withheld).toBe(false)
  })

  it('bounds the cover of a presenter that reaches behind the camera on the sides it does not reach toward', () => {
    for (const [pageRect, withheld] of [[{ x: 70, y: 0, width: 30, height: 30 }, false], [{ x: 0, y: 70, width: 30, height: 30 }, true]] as const) {
      const { scene, draw } = stage()
      const floor = card(scene, true, 0)
      floor.mesh().geometry = new PlaneGeometry(2, 20)
      floor.mesh().rotation.x = -Math.PI / 2
      floor.mesh().position.set(-1.5, -1, 0)
      const above = card(scene, false, 1, new MeshBasicMaterial(), pageRect)
      above.mesh().position.z = 0.5
      draw([floor, above], 0)
      expect(floor.withheld).toBe(withheld)
    }
  })

  it('compares only the part of the canvas inside the window', () => {
    const offscreenAbove = { x: 0, y: -80, width: 100, height: 60 }
    for (const [canvasTop, withheld] of [[-80, false], [0, true]] as const) {
      const { scene, draw } = stage({ x: 0, y: canvasTop, width: 100, height: 100 })
      const below = card(scene, true, 0)
      const above = card(scene, false, 1, new MeshBasicMaterial(), canvasTop === 0 ? { x: 0, y: 20, width: 100, height: 60 } : offscreenAbove)
      draw([below, above], 0)
      expect(below.withheld).toBe(withheld)
    }
  })
})
