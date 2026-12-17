// Knobs dimensions — the camera's field of view and the slab's build
// sizes, shared by the scene, its camera, its dock and its placeholder.
//
// The law: one number each, so the DOM panel, its placeholder and the
// slab built from them agree on every size.
//
// Ownership: Knobs.tsx builds the slab from these; knobsCamera.tsx frames
// it with FOV; knobsDock.ts and KnobsPanelPlaceholder.tsx size the panel
// with RAIL_W.

export const FOV = 42
export const OVERLAY_Z = 50
export const RAIL_W = 320
export const RIM_BUILD = { w: RAIL_W, h: 600 }
export const FACE_Z = 1.4
export const HARDWARE_LIFT = 0.2
export const noRaycast = () => {}
