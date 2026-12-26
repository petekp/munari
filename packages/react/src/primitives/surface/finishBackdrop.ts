// Glass backdrop — each canvas's own copy of what it has drawn, taken when its
// first glass draws and shared by every glass in that render.
//
// The law: a canvas has one backdrop node, and each target it draws to has a
// copy with a size of its own. three makes a target's copy by cloning one
// texture, and a clone shares its image, where the size is kept. After one
// canvas of two resized, the other found its new size already written, kept a
// copy of the old size, and WebGPU rejected its frames: "Texture copy range
// touches outside of" (2026-12-26). three also reads the node's current texture
// when it builds a shader, so one node for the page could hand a canvas the
// other's copy.
//
// A compile stand-in has no framebuffer. Returning false lets three retry
// the node's update on the first real draw (NodeFrame.updateBeforeNode).
//
// Ownership: this module owns the copies. A render target's is freed when the
// target is disposed. The canvas's lasts until its renderer's device is
// destroyed, or is collected with the renderer when the app supplied the device.

import { type EventDispatcher, type Texture, TextureSource } from 'three'
import { type CanvasTarget, type NodeFrame, type Renderer, type RenderTarget, ViewportTextureNode } from 'three/webgpu'
import { nodeObject } from 'three/tsl'
import { isPipelineStandIn } from './surfaceCompileStandIn'

class FinishBackdropNode extends ViewportTextureNode {
  override getTextureForReference(target: RenderTarget | CanvasTarget | null = null): Texture {
    const copy = super.getTextureForReference(target)
    const sharesSize = target !== null && copy.source === super.getTextureForReference(null).source
    if (sharesSize) {
      copy.source = new TextureSource({ width: 1, height: 1 })
      const owner: EventDispatcher<{ dispose: object }> = target
      owner.addEventListener('dispose', () => copy.dispose())
    }
    return copy
  }

  override updateBefore(frame: NodeFrame) {
    if (isPipelineStandIn(frame.object)) return false
    return super.updateBefore(frame)
  }
}

const backdrops = new WeakMap<Renderer, ViewportTextureNode>()

/** The backdrop every glass on `renderer`'s canvas samples. */
export function finishBackdropOf(renderer: Renderer): ViewportTextureNode {
  const held = backdrops.get(renderer)
  if (held) return held
  const backdrop = nodeObject(new FinishBackdropNode())
  backdrops.set(renderer, backdrop)
  return backdrop
}
