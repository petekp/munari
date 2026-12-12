// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { Group, Mesh, MeshBasicMaterial, PerspectiveCamera, PlaneGeometry, Scene, type Material } from 'three'
import { authoredMaterials, withholdMeshLandings, type AuthoredMaterials, type MeshLanding } from './surfaceMeshLanding'

function boxed<T extends Element>(element: T): T {
  element.getBoundingClientRect = () => DOMRect.fromRect({ x: 0, y: 0, width: 100, height: 100 })
  return element
}

function card(parent: Scene | Group, writesColor: boolean, renderOrder = 0, material: Material = new MeshBasicMaterial()): Omit<MeshLanding, 'mesh'> & { mesh: () => Mesh } {
  const mesh = new Mesh(new PlaneGeometry(2, 2), material)
  mesh.renderOrder = renderOrder
  parent.add(mesh)
  const pageBox = boxed(document.createElement('div'))
  return {
    mesh: () => mesh,
    surface: {},
    lifting: () => true,
    writesColor: () => writesColor,
    pageBox: () => pageBox,
    withheld: false,
    waitSince: null,
  }
}

function stage() {
  const scene = new Scene()
  const camera = new PerspectiveCamera(50, 1, 0.1, 100)
  camera.position.z = 5
  camera.updateMatrixWorld()
  const canvas = boxed(document.createElement('canvas'))
  const draw = (landings: MeshLanding[], now: number, drawn: Scene = scene, authored: AuthoredMaterials = authoredMaterials(landings)) => {
    drawn.updateMatrixWorld()
    withholdMeshLandings(landings, drawn, camera, canvas, now, authored)
  }
  return { scene, draw }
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
})
