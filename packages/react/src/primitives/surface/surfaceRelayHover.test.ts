// @vitest-environment happy-dom
import * as THREE from 'three'
import { HOVER_ATTR } from '@munari/core'
import { beforeEach, describe, expect, it } from 'vitest'
import { createRelayHover, type RelayHover } from './surfaceRelayHover'

const MIDDLE = { u: 0.5, v: 0.5 }

let glCanvas: HTMLCanvasElement
let content: HTMLElement

beforeEach(() => {
  document.body.innerHTML = ''
  glCanvas = document.createElement('canvas')
  content = document.createElement('div')
  content.getBoundingClientRect = () => new DOMRect(0, 0, 100, 100)
  document.body.append(glCanvas, content)
})

function mountCard() {
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.MeshBasicMaterial())
  return createRelayHover(() => mesh, () => ({ gl: { domElement: glCanvas } }))
}

const enter = (hover: RelayHover) => hover.forward(content, MIDDLE.u, MIDDLE.v, 'move')
const isHovered = () => content.hasAttribute(HOVER_ATTR)

describe('the hover of a three.js card that unmounts', () => {
  it('ends', () => {
    const hover = mountCard()
    enter(hover)
    hover.end()
    expect(isHovered()).toBe(false)
  })

  it('stays when the other card shows the same content', () => {
    const left = mountCard()
    const right = mountCard()
    enter(left)
    enter(right)
    left.end()
    expect(isHovered()).toBe(true)
  })
})
