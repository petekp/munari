// Stress materials (/gpu) constants — the sizes, limits, colors and key light values every part shares.
//
// Each value carries the reason it has this number; the checks and the cells read them from here.

export const CANVAS_ID = 'stress-materials-gpu'
// Five cells to a row of the 661 px stage, and eight rows in 520 px: a Surface
// below the window's edge is offscreen and never draws, so every row must fit.
export const CELL_WIDTH = 120
export const CELL_HEIGHT = 56
export const READY_LIMIT_MS = 10_000
export const SCENE_LIMIT_MS = 20_000
// A pipeline compiles beside the frame (AGENTS.md: never block a frame), so
// the pixels of a freshly assigned material arrive some frames after the status.
export const DRAW_LIMIT_MS = 8_000
// Frames between two material changes of one storm round, and rounds per
// pressure step: from pressure 2 every Surface sees each variant.
export const FRAMES_PER_ROUND = 2
export const ROUNDS_PER_PRESSURE = 15
// A pixel counts as changed when it moves this far (RGB distance, 0-441) past
// the largest drift between two reads of the same unlit draw.
export const CHANGE_MARGIN = 6
// Read points per cell: a 3x3 grid inside the cell, away from rounded edges.
export const SAMPLE_FRACTIONS = [0.25, 0.5, 0.75] as const
// A texture the shader samples straight through reads back within rounding.
export const EXACT_COLOR_DISTANCE = 12
export const VIDEO_SIZE = 64
export const VIDEO_REFRESH_MS = 33
export const VIDEO_READY_LIMIT_MS = 8_000
export const LTC_SIZE = 64
export const LTC_FORMAT = 'rgba16float'
// The fisheye manifest declares two per-vertex attributes (aSlope, aLens) that
// the Surface fills through setExtraAttribute; without them every draw of the
// pipeline is rejected. The mesh needs a vertex to carry them.
export const FISHEYE_EXTRA_ATTRIBUTES = 2
export const EXTRA_ATTRIBUTE_VALUE = 0.4
export const EXTRA_MESH_SEGMENTS = [2, 2] as const
export const CONTENT_RGB = 'rgb(120, 140, 170)'
export const CONTENT_TRANSLUCENT = 'rgba(120, 140, 170, 0.6)'
// A finish with a color paints its body in the scene through this property
// (decisions.md renderer.md #79); the capture root writes it as transparent,
// so an opaque background of the content's own would hide the finish.
export const CONTENT_BODY = `var(--munari-body, ${CONTENT_RGB})`
// One key over the middle of the stage, bright and then dim at the same
// place: a lit finish's brightness follows the key's, so the change cannot
// cancel by geometry the way a move of the key across the page can
// (a move from (40, 40, z 300) to (600, 700, z 120) changed the cards by 2 of 441).
export const KEY_BRIGHT = { x: 330, y: 260, z: 200, brightness: 3 }
export const KEY_DIM = { x: 330, y: 260, z: 200, brightness: 0.2 }
// The key-light check reads each finish cell over this grid of columns and
// rows, so a change the nine samples miss still counts.
export const CELL_GRID = [24, 16] as const
// A key-lit finish answers the dimmed key when its cell's mean change passes
// the mean change between two reads of the bright key by this much (RGB
// distance, 0-441). Two reads moved no pixel of any finish; dimming moved
// rubber-black, the darkest key-lit finish, by a mean of 1.51, and each metal
// by at most 0.27 (whole-cell grid, both engines, m2, 2026-12-20). Those cells
// were 150 x 84 px; at the present size the smallest move is 0.95 (m2, 2026-12-21).
export const KEY_RESPONSE_MARGIN = 0.5
// The brightest channel, 0-255, below which a body is too black to answer the
// key over its cell. lacquer-black (11) moved by 0.13 and rubber-black (46) by
// 0.95, so this is about halfway (CI, 2026-12-27; m2, 2026-12-21).
export const KEY_LIT_CHANNEL = 28
export const CENTER_SAMPLE = 4
// The cells sit 8 px apart (stress.css); a bleed this wide stays inside the
// gap, and the outer samples read this far outside each edge to see it.
export const BLEED_PX = 6
export const OUTSIDE_SAMPLE_PX = 3

export const RED = [220, 30, 30] as const
export const BLUE = [30, 60, 220] as const
export const GREEN = [30, 200, 60] as const
export const VIDEO_GREEN = [0, 200, 0] as const
