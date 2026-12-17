// Room environment — three's RoomEnvironment, baked for the reflections of
// Light's lamp, Lamp's lantern and Polymer's physical body.
//
// The law: the room's pipelines are built off the frame before the bake,
// so the bake blocks nothing (decisions.md #81, #135), and the room is
// disposed only once the bake has settled, since its prebuild reads the
// room's geometry and materials across awaits.
//
// Ownership: each scene assigns the texture and disposes the bake.

import type { WebGPURenderer } from 'three/webgpu'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import { bakeEnvironment, type BakedEnvironment } from '@petepetrash/munari/advanced'

// The blur the three scenes baked the room with before bakeEnvironment,
// kept so their reflections do not change with the move.
export const ROOM_BLUR_RADIANS = 0.04

export async function bakeRoomEnvironment(renderer: WebGPURenderer): Promise<BakedEnvironment> {
  const room = new RoomEnvironment()
  try {
    return await bakeEnvironment(renderer, { kind: 'scene', scene: room }, { blurRadians: ROOM_BLUR_RADIANS })
  } finally {
    room.dispose()
  }
}
