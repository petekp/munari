// Glass backdrop — captures the current framebuffer when the glass draws.
// A compile stand-in has no framebuffer. Returning false lets three retry
// the node's update on the first real draw (NodeFrame.updateBeforeNode).

import { type NodeFrame, ViewportTextureNode } from 'three/webgpu'
import { nodeObject } from 'three/tsl'
import { isPipelineStandIn } from './surfaceCompileStandIn'

class FinishBackdropNode extends ViewportTextureNode {
  override updateBefore(frame: NodeFrame) {
    if (isPipelineStandIn(frame.object)) return false
    return super.updateBefore(frame)
  }
}

export const finishBackdrop = nodeObject(new FinishBackdropNode())
