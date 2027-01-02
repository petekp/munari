// Edge light border ring — static 16-vertex, 48-index chamfered hollow ring
// shared by `/gpu` outer glow and flat plain-face edge light draws.
//
// The law: outer vertices carry `position.z = 0` and inner vertices carry
// `position.z = 1`, with `uv` selecting which axis pulls inward from the card
// corner (`(1, 0)` horizontally, `(0, 1)` vertically). The 8 quads wind CCW
// around the perimeter so back-face culling keeps the ring visible both when
// open and when inner vertices collapse to `(0, 0)` on pills or tiny cards.
//
// Ownership: `surfaceEdgeLightDraw.ts` builds one ring per light and disposes
// its buffers with the light.

import { EDGE_LOOK } from '@munari/core'
import { GPU_BUFFER_USAGE_COPY_DST, GPU_BUFFER_USAGE_INDEX, GPU_BUFFER_USAGE_VERTEX } from './gpuConstants'
import { retireGpuResource } from './gpuRetire'
import { computeAabb } from './math'
import { FRAME_UNIFORMS_WGSL } from './surfaceDrawState'
import type { GpuGeometry } from './surfacePlane'

// 1 px margin past EDGE_LOOK.leastMixRadius so the inner cutout never clips the inner glow.
const FACE_RING_INSET = EDGE_LOOK.leastMixRadius + 1

const RING_CORNERS: readonly (readonly [number, number, number, number])[] = [
  [-1, 1, 1, 0],
  [-1, 1, 0, 1],
  [-1, -1, 0, 1],
  [-1, -1, 1, 0],
  [1, -1, 1, 0],
  [1, -1, 0, 1],
  [1, 1, 0, 1],
  [1, 1, 1, 0],
]

/** Vertex stage for flat plain-face edge light draws on the hollow 15 px inner ring. */
export const PLAIN_FACE_RING_WGSL = /* wgsl */ `
${FRAME_UNIFORMS_WGSL}
@group(0) @binding(0) var<uniform> frame: FrameUniforms;
struct VsIn {
  @location(0) position: vec3f,
  @location(1) uv: vec2f,
};
struct VsOut {
  @builtin(position) pos: vec4f,
  @location(0) uv: vec2f,
};
@vertex fn vsMain(in: VsIn) -> VsOut {
  let half = frame.size * 0.5;
  let radii = frame.radii;
  let right = in.position.x > 0.0;
  let top = in.position.y > 0.0;
  let r = max(select(select(radii.w, radii.z, right), select(radii.x, radii.y, right), top), 0.0);
  let maxR = max(max(radii.x, radii.y), max(radii.z, radii.w));
  let canCut = half.x > maxR + ${FACE_RING_INSET}.0 && half.y > maxR + ${FACE_RING_INSET}.0;
  let innerInset = vec2f(${FACE_RING_INSET}.0) + in.uv * max(r - ${FACE_RING_INSET}.0, 0.0);
  let innerAt = select(vec2f(0.0), max(half - innerInset, vec2f(0.0)), canCut);
  let place = in.position.xy * select(half, innerAt, in.position.z > 0.5);
  var out: VsOut;
  out.pos = frame.mvp * vec4f(place, 0.0, 1.0);
  let u = select(0.5, place.x / frame.size.x + 0.5, frame.size.x > 0.0);
  let v = select(0.5, place.y / frame.size.y + 0.5, frame.size.y > 0.0);
  out.uv = vec2f(u, v);
  return out;
}
`

/** Builds one static 16-vertex hollow chamfered border ring on `device`. */
export function createBorderRingGeometry(device: GPUDevice): GpuGeometry {
  const vertexCount = 16
  const positions = new Float32Array(vertexCount * 3)
  const uvs = new Float32Array(vertexCount * 2)
  const indices = new Uint32Array(8 * 6)
  for (let i = 0; i < 8; i++) {
    const corner = RING_CORNERS[i]
    if (!corner) continue
    const [sx, sy, ux, uy] = corner
    const o = i * 3
    const n = (i + 8) * 3
    positions[o] = sx
    positions[o + 1] = sy
    positions[o + 2] = 0
    positions[n] = sx
    positions[n + 1] = sy
    positions[n + 2] = 1
    uvs[i * 2] = ux
    uvs[i * 2 + 1] = uy
    uvs[(i + 8) * 2] = ux
    uvs[(i + 8) * 2 + 1] = uy
    const next = (i + 1) & 7
    const k = i * 6
    indices[k] = i
    indices[k + 1] = next
    indices[k + 2] = 8 + next
    indices[k + 3] = i
    indices[k + 4] = 8 + next
    indices[k + 5] = 8 + i
  }
  const make = (data: Float32Array<ArrayBuffer> | Uint32Array<ArrayBuffer>, usage: number) => {
    const buf = device.createBuffer({ label: 'munari-edge-light-ring', size: Math.max(4, data.byteLength), usage: usage | GPU_BUFFER_USAGE_COPY_DST })
    device.queue.writeBuffer(buf, 0, data)
    return buf
  }
  const posBuffer = make(positions, GPU_BUFFER_USAGE_VERTEX)
  const uvBuffer = make(uvs, GPU_BUFFER_USAGE_VERTEX)
  const indexBuffer = make(indices, GPU_BUFFER_USAGE_INDEX)
  const boxIndices = { first: 0, count: indices.length }
  return {
    positions,
    uvs,
    indices,
    vertexCount,
    posBuffer,
    uvBuffer,
    indexBuffer,
    indexCount: indices.length,
    boxIndices,
    extraBuffers: new Map(),
    bounds: computeAabb(positions),
    deformed: false,
    positionsVersion: 0,
    updatePositions() {},
    drawTriangles() {},
    setExtraAttribute() {},
    dispose() {
      retireGpuResource(device, posBuffer)
      retireGpuResource(device, uvBuffer)
      retireGpuResource(device, indexBuffer)
    },
  }
}

/** True when `uvRect` matches the default un-aproned `[0, 0, 1, 1]` box. */
export function hasNoApron(uvRect: readonly [number, number, number, number] | undefined): boolean {
  return !uvRect || (uvRect[0] === 0 && uvRect[1] === 0 && uvRect[2] === 1 && uvRect[3] === 1)
}
