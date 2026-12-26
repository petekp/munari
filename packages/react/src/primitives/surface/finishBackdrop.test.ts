import * as THREE from 'three'
import { CanvasTarget, NodeFrame, WebGPURenderer } from 'three/webgpu'
import { screenUV } from 'three/tsl'
import { describe, expect, it } from 'vitest'
import { finishBackdropOf } from './finishBackdrop'

interface Copy {
  readonly texture: THREE.Texture
  readonly allocated: string
  readonly drawn: string
}

function canvas(width: number, height: number) {
  const target = new CanvasTarget(Object.assign(Object.create(null), { width, height, style: {} }))
  const allocations = new Map<THREE.FramebufferTexture, { version: number; size: string }>()
  const copies: Copy[] = []
  const frame = new NodeFrame()
  let renderTarget: THREE.RenderTarget | null = null
  const renderer: WebGPURenderer = Object.assign(Object.create(WebGPURenderer.prototype), {
    getRenderTarget: () => renderTarget,
    getCanvasTarget: () => target,
    copyFramebufferToTexture: (texture: THREE.FramebufferTexture) => {
      const size = texture.image.width + 'x' + texture.image.height
      if (allocations.get(texture)?.version !== texture.version) allocations.set(texture, { version: texture.version, size })
      const drawn = renderTarget ?? target.getDrawingBufferSize(new THREE.Vector2())
      copies.push({ texture, allocated: allocations.get(texture)?.size ?? '', drawn: drawn.width + 'x' + drawn.height })
    },
  })
  frame.renderer = renderer
  const draw = (into: THREE.RenderTarget | null = null, cards = 1) => {
    renderTarget = into
    frame.renderId += 1
    const backdrop = finishBackdropOf(renderer)
    for (let card = 0; card < cards; card++) frame.updateBeforeNode(backdrop.sample(screenUV))
    const copy = copies.at(-1)
    if (!copy) throw new Error('the draw took no copy')
    return copy
  }
  return { renderer, target, copies, draw }
}

describe('finishBackdropOf', () => {
  it('gives each renderer one backdrop of its own', () => {
    const first = canvas(800, 600).renderer
    const second = canvas(800, 600).renderer
    expect(finishBackdropOf(first)).toBe(finishBackdropOf(first))
    expect(finishBackdropOf(second)).not.toBe(finishBackdropOf(first))
  })

  it('copies each canvas at its own size when two canvases resize together', () => {
    const first = canvas(800, 600)
    const second = canvas(800, 600)
    expect(first.draw().texture).not.toBe(second.draw().texture)
    for (const { target } of [first, second]) target.setSize(1200, 900)
    first.draw()
    second.draw()
    for (const { copies } of [first, second]) expect(copies.map(({ allocated }) => allocated)).toEqual(['800x600', '1200x900'])
  })

  it('copies a canvas and a render target at their own sizes', () => {
    const { draw, target } = canvas(800, 600)
    const into = new THREE.RenderTarget(800, 600)
    draw()
    draw(into)
    target.setSize(400, 300)
    into.setSize(400, 300)
    for (const { allocated, drawn } of [draw(), draw(into)]) expect(allocated).toBe(drawn)
  })

  it('copies a render once however many cards are glass', () => {
    const { copies, draw } = canvas(800, 600)
    draw(null, 3)
    expect(copies).toHaveLength(1)
  })

  it('frees a copy with the target it was taken from', () => {
    const { draw } = canvas(800, 600)
    const into = new THREE.RenderTarget(800, 600)
    const { texture } = draw(into)
    let freed = 0
    texture.addEventListener('dispose', () => { freed += 1 })
    into.dispose()
    expect(freed).toBe(1)
  })
})
