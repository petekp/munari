// @vitest-environment happy-dom
import * as THREE from 'three'
import { HOVER_ATTR, trackPointerPlace } from '@munari/core'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createRelayHover, type RelayHover } from './surfaceRelayHover'

const MIDDLE = { u: 0.5, v: 0.5 }

let camera: THREE.PerspectiveCamera
let glCanvas: HTMLCanvasElement
let content: HTMLElement
let stopPlace: () => void

beforeEach(() => {
  document.body.innerHTML = ''
  camera = new THREE.PerspectiveCamera(50, 1, 0.1, 100)
  camera.position.z = 5
  camera.updateMatrixWorld()
  glCanvas = document.createElement('canvas')
  glCanvas.getBoundingClientRect = () => new DOMRect(0, 0, 200, 200)
  content = document.createElement('div')
  content.getBoundingClientRect = () => new DOMRect(0, 0, 100, 100)
  document.body.append(glCanvas, content)
  stopPlace = trackPointerPlace()
  moveMouse(0)
})
afterEach(() => stopPlace())

function moveMouse(buttons: number) {
  const move = new PointerEvent('pointermove', { bubbles: true, clientX: 100, clientY: 100, pointerType: 'mouse', pointerId: 1, buttons })
  Object.defineProperty(move, 'isTrusted', { value: true })
  document.body.dispatchEvent(move)
}

function mountCard() {
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.MeshBasicMaterial())
  mesh.updateWorldMatrix(true, false)
  const hover = createRelayHover(() => mesh, () => ({ camera, gl: { domElement: glCanvas } }))
  return { mesh, hover }
}

const enter = (hover: RelayHover) => hover.forward(content, MIDDLE.u, MIDDLE.v, 'move')
const isHovered = () => content.hasAttribute(HOVER_ATTR)

describe('the hover of a three.js card under a still mouse', () => {
  it.each<[string, (mesh: THREE.Mesh) => void]>([
    ['the card moves away', (mesh) => { mesh.position.x = 3 }],
    ['the camera turns away', () => { camera.position.x = 3 }],
  ])('ends when %s', (_, leave) => {
    const { mesh, hover } = mountCard()
    enter(hover)
    glCanvas.style.cursor = 'pointer'
    leave(mesh)
    hover.step()
    expect(isHovered()).toBe(false)
    expect(glCanvas.style.cursor).toBe('')
  })

  it('stays while the card moves and is still under the mouse', () => {
    const { mesh, hover } = mountCard()
    enter(hover)
    mesh.position.x = 0.5
    hover.step()
    expect(isHovered()).toBe(true)
  })

  it('waits for the release when a button is held, then ends', () => {
    const { mesh, hover } = mountCard()
    enter(hover)
    moveMouse(1)
    mesh.position.x = 3
    hover.step()
    expect(isHovered()).toBe(true)
    moveMouse(0)
    hover.step()
    expect(isHovered()).toBe(false)
  })

  it('ends when the card unmounts', () => {
    const { hover } = mountCard()
    enter(hover)
    hover.end()
    expect(isHovered()).toBe(false)
  })

  it('stays when the other card that shows the same content leaves or unmounts', () => {
    const left = mountCard()
    const right = mountCard()
    enter(left.hover)
    enter(right.hover)
    left.mesh.position.x = 3
    left.hover.step()
    left.hover.end()
    expect(isHovered()).toBe(true)
  })
})
