// Paint chrome heightfield — converts DOM-measured Windows 95 panel controls
// into a 1:1 CSS-px RGBA normal/height/AO texture for the real-time point-lit
// `paintChromeBevel.material.ts` shader.
//
// The law: top-down byte rows match WebGPU `texUv = vec2f(uv.x, 1.0 - uv.y)`.
// World normals use `+X` right, `+Y` up (toward the top of the panel), `+Z`
// toward the viewer. Channel packing in `rgba8unorm`:
//   R = 0.5 + 0.5 * nx   (left < 128, right > 128)
//   G = 0.5 + 0.5 * ny   (down < 128, up > 128)
//   B = elevation        (128 = flush deck, > 128 raised, < 128 sunken)
//   A = cavity AO        (255 = open, < 255 = crease/socket darkening)
//
// Ownership: pure rasterization lives here; `PaintChromePanel.tsx` observes
// resize/mutation/scroll/press and uploads the resulting bytes to WebGPU.

export type ChromeDepthKind =
  | 'frame'
  | 'raised'
  | 'pressed'
  | 'sunken'
  | 'ridge'
  | 'floating'
  | 'swatch'

export interface ChromeControlBox {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
  readonly kind: ChromeDepthKind
  readonly bevelPx?: number
}

export interface ChromeHeightfieldData {
  readonly width: number
  readonly height: number
  readonly bytes: Uint8Array<ArrayBuffer>
}

// Elevation bytes (0..255). 128 is flush deck (0px).
const H_DECK = 128
const H_FRAME = 136
const H_RAISED = 176
const H_PRESSED = 92
const H_SUNKEN = 76
const H_RIDGE_GROOVE = 114
const H_SWATCH = 104
const H_FLOATING = 224

// Paint order guarantees nested controls stamp cleanly over their parent wells.
const KIND_ORDER = {
  frame: 0,
  ridge: 1,
  sunken: 2,
  swatch: 3,
  raised: 4,
  pressed: 5,
  floating: 6,
} as const satisfies Record<ChromeDepthKind, number>

const DEFAULT_BEVEL_PX = {
  frame: 2.0,
  ridge: 3.0,
  sunken: 2.0,
  swatch: 2.0,
  raised: 2.5,
  pressed: 2.5,
  floating: 2.5,
} as const satisfies Record<ChromeDepthKind, number>

const RAISED_TARGET_HEIGHT = {
  frame: H_FRAME,
  raised: H_RAISED,
  floating: H_FLOATING,
} as const satisfies Record<'frame' | 'raised' | 'floating', number>

const SUNKEN_TARGET_HEIGHT = {
  sunken: H_SUNKEN,
  pressed: H_PRESSED,
  swatch: H_SWATCH,
} as const satisfies Record<'sunken' | 'pressed' | 'swatch', number>

const SUNKEN_FLOOR_AO = {
  sunken: 232,
  pressed: 230,
  swatch: 248,
} as const satisfies Record<'sunken' | 'pressed' | 'swatch', number>

const CHAMFER_SLOPE = 0.78

function clampByte(value: number): number {
  const n = Math.round(value)
  if (n < 0) return 0
  if (n > 255) return 255
  return n
}

function encodeNormalByte(n: number): number {
  return clampByte((0.5 + 0.5 * n) * 255)
}

function setPixel(
  bytes: Uint8Array,
  width: number,
  px: number,
  py: number,
  nx: number,
  ny: number,
  h: number,
  ao: number,
): void {
  const idx = (py * width + px) * 4
  bytes[idx] = encodeNormalByte(nx)
  bytes[idx + 1] = encodeNormalByte(ny)
  bytes[idx + 2] = clampByte(h)
  bytes[idx + 3] = clampByte(ao)
}

function blendContactAo(
  bytes: Uint8Array,
  width: number,
  height: number,
  px: number,
  py: number,
  aoFactor: number,
): void {
  if (px < 0 || px >= width || py < 0 || py >= height) return
  const idx = (py * width + px) * 4 + 3
  const current = bytes[idx] ?? 255
  bytes[idx] = Math.min(current, clampByte(aoFactor))
}

function edgeSlopeVector(
  dl: number,
  dr: number,
  dt: number,
  db: number,
  bevel: number,
): readonly [number, number, number] {
  const minEdge = Math.min(dl, dr, dt, db)
  if (minEdge >= bevel) return [0, 0, 1]

  const wl = dl < bevel ? 1 - dl / bevel : 0
  const wr = dr < bevel ? 1 - dr / bevel : 0
  const wt = dt < bevel ? 1 - dt / bevel : 0
  const wb = db < bevel ? 1 - db / bevel : 0

  // Outward direction: left=-X, right=+X, top=+Y (up), bottom=-Y (down).
  const vx = wr - wl
  const vy = wt - wb
  const mag = Math.hypot(vx, vy)
  if (mag < 1e-4) return [0, 0, minEdge / bevel]
  const t = Math.max(0, Math.min(1, minEdge / bevel))
  return [(vx / mag) * CHAMFER_SLOPE, (vy / mag) * CHAMFER_SLOPE, t]
}

interface ClampedRect {
  readonly x0: number
  readonly y0: number
  readonly x1: number
  readonly y1: number
}

function clampBoxRect(
  box: ChromeControlBox,
  width: number,
  height: number,
): ClampedRect | null {
  const x0 = Math.max(0, Math.floor(box.x))
  const y0 = Math.max(0, Math.floor(box.y))
  const x1 = Math.min(width, Math.ceil(box.x + box.width))
  const y1 = Math.min(height, Math.ceil(box.y + box.height))
  if (x1 <= x0 || y1 <= y0) return null
  return { x0, y0, x1, y1 }
}

function stampRaisedBox(
  bytes: Uint8Array,
  width: number,
  height: number,
  rect: ClampedRect,
  bevel: number,
  targetHeight: number,
): void {
  const { x0, y0, x1, y1 } = rect
  const maxB = Math.max(0.5, Math.min(bevel, (x1 - x0) * 0.5, (y1 - y0) * 0.5))

  // Subtle 1px contact occlusion seam outside raised/floating controls.
  const seamAo = targetHeight >= H_FLOATING ? 198 : 215
  for (let px = x0 - 1; px <= x1; px++) {
    blendContactAo(bytes, width, height, px, y0 - 1, seamAo)
    blendContactAo(bytes, width, height, px, y1, seamAo)
  }
  for (let py = y0; py < y1; py++) {
    blendContactAo(bytes, width, height, x0 - 1, py, seamAo)
    blendContactAo(bytes, width, height, x1, py, seamAo)
  }

  for (let py = y0; py < y1; py++) {
    const dt = py - y0 + 0.5
    const db = y1 - 1 - py + 0.5
    for (let px = x0; px < x1; px++) {
      const dl = px - x0 + 0.5
      const dr = x1 - 1 - px + 0.5
      const [nx, ny, t] = edgeSlopeVector(dl, dr, dt, db, maxB)
      const h = H_DECK + (targetHeight - H_DECK) * t
      setPixel(bytes, width, px, py, nx, ny, h, 255)
    }
  }
}

function stampSunkenBox(
  bytes: Uint8Array,
  width: number,
  rect: ClampedRect,
  bevel: number,
  targetHeight: number,
  floorAo: number,
): void {
  const { x0, y0, x1, y1 } = rect
  const maxB = Math.max(0.5, Math.min(bevel, (x1 - x0) * 0.5, (y1 - y0) * 0.5))

  for (let py = y0; py < y1; py++) {
    const dt = py - y0 + 0.5
    const db = y1 - 1 - py + 0.5
    for (let px = x0; px < x1; px++) {
      const dl = px - x0 + 0.5
      const dr = x1 - 1 - px + 0.5
      const [outNx, outNy, t] = edgeSlopeVector(dl, dr, dt, db, maxB)
      // Inward bevel walls flip the outward normal signs.
      const nx = -outNx
      const ny = -outNy
      const h = H_DECK + (targetHeight - H_DECK) * t
      const ao = t < 1 ? 175 + (floorAo - 175) * t : floorAo
      setPixel(bytes, width, px, py, nx, ny, h, ao)
    }
  }
}

function stampRidgeBox(
  bytes: Uint8Array,
  width: number,
  rect: ClampedRect,
  band: number,
): void {
  const { x0, y0, x1, y1 } = rect
  const half = Math.max(1, band * 0.5)

  for (let py = y0; py < y1; py++) {
    const dt = py - y0 + 0.5
    const db = y1 - 1 - py + 0.5
    for (let px = x0; px < x1; px++) {
      const dl = px - x0 + 0.5
      const dr = x1 - 1 - px + 0.5
      const minEdge = Math.min(dl, dr, dt, db)
      if (minEdge >= band) continue

      const [outNx, outNy] = edgeSlopeVector(dl, dr, dt, db, band)
      const isOuter = minEdge < half
      const sign = isOuter ? -1 : 1
      const depthT = isOuter ? minEdge / half : (band - minEdge) / half
      const h = H_DECK + (H_RIDGE_GROOVE - H_DECK) * Math.max(0, Math.min(1, depthT))
      const ao = 255 - 48 * Math.max(0, Math.min(1, depthT))
      setPixel(bytes, width, px, py, outNx * sign * 0.72, outNy * sign * 0.72, h, ao)
    }
  }
}

function stampBox(
  bytes: Uint8Array,
  width: number,
  height: number,
  box: ChromeControlBox,
): void {
  const rect = clampBoxRect(box, width, height)
  if (!rect) return
  const bevel = box.bevelPx ?? DEFAULT_BEVEL_PX[box.kind]

  if (box.kind === 'frame' || box.kind === 'raised' || box.kind === 'floating') {
    stampRaisedBox(bytes, width, height, rect, bevel, RAISED_TARGET_HEIGHT[box.kind])
    return
  }
  if (box.kind === 'ridge') {
    stampRidgeBox(bytes, width, rect, bevel)
    return
  }
  stampSunkenBox(
    bytes,
    width,
    rect,
    bevel,
    SUNKEN_TARGET_HEIGHT[box.kind],
    SUNKEN_FLOOR_AO[box.kind],
  )
}

export function rasterizeChromeHeightfield(
  width: number,
  height: number,
  boxes: readonly ChromeControlBox[],
  hasOuterBevel: boolean,
): ChromeHeightfieldData {
  const w = Math.max(1, Math.round(width))
  const h = Math.max(1, Math.round(height))
  const bytes = new Uint8Array(w * h * 4)

  for (let i = 0; i < w * h; i++) {
    const idx = i * 4
    bytes[idx] = 128
    bytes[idx + 1] = 128
    bytes[idx + 2] = H_DECK
    bytes[idx + 3] = 255
  }

  if (hasOuterBevel) {
    stampRaisedBox(bytes, w, h, { x0: 0, y0: 0, x1: w, y1: h }, 2.0, H_FRAME)
  }

  const ordered = [...boxes].sort((a, b) => KIND_ORDER[a.kind] - KIND_ORDER[b.kind])
  for (const box of ordered) {
    stampBox(bytes, w, h, box)
  }

  return { width: w, height: h, bytes }
}

function parseDepthKind(value: string | undefined): ChromeDepthKind | null {
  switch (value) {
    case 'frame':
    case 'raised':
    case 'pressed':
    case 'sunken':
    case 'ridge':
    case 'floating':
    case 'swatch':
      return value
    default:
      return null
  }
}

function resolveElementDepthKind(el: HTMLElement, raw: ChromeDepthKind): ChromeDepthKind {
  const isPressed = el.getAttribute('aria-pressed') === 'true'
  const isPressing = el.dataset.mpPressing === 'true'
  if (raw === 'raised' && (isPressed || isPressing)) return 'pressed'
  if ((raw === 'floating' || raw === 'swatch') && isPressing) return 'pressed'
  return raw
}

interface ClipBounds {
  readonly left: number
  readonly top: number
  readonly right: number
  readonly bottom: number
}

function findScrollClipBounds(el: HTMLElement, root: HTMLElement): ClipBounds | null {
  let cursor = el.parentElement
  let clip: ClipBounds | null = null
  while (cursor && cursor !== root) {
    const style = getComputedStyle(cursor)
    const scrolls =
      style.overflowY === 'auto' ||
      style.overflowY === 'scroll' ||
      style.overflowX === 'auto' ||
      style.overflowX === 'scroll'
    if (scrolls) {
      const r = cursor.getBoundingClientRect()
      clip = clip
        ? {
            left: Math.max(clip.left, r.left),
            top: Math.max(clip.top, r.top),
            right: Math.min(clip.right, r.right),
            bottom: Math.min(clip.bottom, r.bottom),
          }
        : { left: r.left, top: r.top, right: r.right, bottom: r.bottom }
    }
    cursor = cursor.parentElement
  }
  return clip
}

export function measureChromeControlBoxes(root: HTMLElement): readonly ChromeControlBox[] {
  const rootRect = root.getBoundingClientRect()
  if (rootRect.width <= 0 || rootRect.height <= 0) return []

  const nodes = root.querySelectorAll<HTMLElement>('[data-mp-depth]')
  const boxes: ChromeControlBox[] = []

  for (const el of nodes) {
    const raw = parseDepthKind(el.dataset.mpDepth)
    if (!raw) continue
    const r = el.getBoundingClientRect()
    if (r.width <= 0 || r.height <= 0) continue

    let left = r.left
    let top = r.top
    let right = r.right
    let bottom = r.bottom

    const clip = findScrollClipBounds(el, root)
    if (clip) {
      left = Math.max(left, clip.left)
      top = Math.max(top, clip.top)
      right = Math.min(right, clip.right)
      bottom = Math.min(bottom, clip.bottom)
      if (right <= left || bottom <= top) continue
    }

    boxes.push({
      x: left - rootRect.left,
      y: top - rootRect.top,
      width: right - left,
      height: bottom - top,
      kind: resolveElementDepthKind(el, raw),
    })
  }

  return boxes
}
