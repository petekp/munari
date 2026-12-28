// CSS object-fit and object-position math — the pure placement law for
// drawing a replaced media element (`<img>`, `<video>`) directly into a 2D
// backing store without DOM capture.
//
// The law: CSS Images Level 3 sizing computes the unclipped destination box
// (`dx, dy, dw, dh`) inside the media element's content box. Offsets are left
// unclipped so callers can snap `dx, dy` to device pixels inside a content-box
// clip: measured 2026-12-27 in Chrome 160 at DPR 2 (`CanvasDrawElement` off),
// pre-cropping fractional `sx/sy/sw/sh` on `none` and `scale-down` at
// `20% 80%` differed by max 33–77 levels (1,104–1,582 px), while device-snapped
// unclipped `drawImage` inside `rect()` clip matched the native page with
// maxDiff = 0 (0 px differing) across all 5 `object-fit` modes.
//
// Computed `object-position` may contain `calc()` (for example, `right 10px
// top 0` computes to `calc(100% - 10px) 0%`). Expressions we cannot evaluate
// exactly return `null` so callers refuse direct capture instead of silently
// centering.
//
// Ownership: `@munari/core` owns this pure geometry; `@petepetrash/munari/gpu`
// (`directMediaStyle.ts` and `directMediaSource.ts`) consumes it.

export interface MediaPlacement {
  readonly dx: number
  readonly dy: number
  readonly dw: number
  readonly dh: number
}

export interface MediaFitInput {
  readonly naturalWidth: number
  readonly naturalHeight: number
  readonly boxWidth: number
  readonly boxHeight: number
  readonly objectFit: string
  readonly objectPosition: string
}

const X_KEYWORDS = new Map<string, number>([
  ['left', 0],
  ['center', 0.5],
  ['right', 1],
])

const Y_KEYWORDS = new Map<string, number>([
  ['top', 0],
  ['center', 0.5],
  ['bottom', 1],
])

const NUMBER_RE = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i

function isPositiveFinite(value: number): boolean {
  return Number.isFinite(value) && value > 0
}

/** Splits CSS value on top-level whitespace (depth 0). Returns `null` on unbalanced parens. */
function splitTopLevelTokens(value: string): string[] | null {
  const tokens: string[] = []
  let depth = 0
  let start = -1
  for (let i = 0; i < value.length; i += 1) {
    const ch = value[i]
    if (ch === undefined) continue
    if (ch === '(') {
      if (start === -1) start = i
      depth += 1
    } else if (ch === ')') {
      depth -= 1
      if (depth < 0) return null
    } else if (/\s/.test(ch) && depth === 0) {
      if (start !== -1) {
        tokens.push(value.slice(start, i))
        start = -1
      }
    } else if (start === -1) {
      start = i
    }
  }
  if (depth !== 0) return null
  if (start !== -1) tokens.push(value.slice(start))
  return tokens
}

function parseLengthTerm(raw: string, free: number): number | null {
  const token = raw.trim().toLowerCase()
  if (token === '' || token === '0' || token === '+0' || token === '-0') return 0
  if (token.endsWith('%')) {
    const num = token.slice(0, -1)
    if (!NUMBER_RE.test(num)) return null
    const percent = Number(num)
    return Number.isFinite(percent) ? (free * percent) / 100 : null
  }
  if (token.endsWith('px')) {
    const num = token.slice(0, -2)
    if (!NUMBER_RE.test(num)) return null
    const px = Number(num)
    return Number.isFinite(px) ? px : null
  }
  return null
}

/** Evaluates linear `calc()` sums/differences of `%`, `px`, and `0` terms. */
function parseCalcExpression(inner: string, free: number): number | null {
  if (inner.includes('(') || inner.includes(')') || inner.includes('*') || inner.includes('/')) return null
  const tokens = inner.trim().split(/\s+/).filter((t) => t.length > 0)
  if (tokens.length === 0) return null
  let total = 0
  let sign = 1
  let expectTerm = true
  for (const tok of tokens) {
    if (expectTerm) {
      if (tok === '+' || tok === '-') return null
      const term = parseLengthTerm(tok, free)
      if (term === null) return null
      total += sign * term
      expectTerm = false
    } else {
      if (tok === '+') sign = 1
      else if (tok === '-') sign = -1
      else return null
      expectTerm = true
    }
  }
  if (expectTerm || !Number.isFinite(total)) return null
  return total
}

function parseAxisLength(token: string, containerSpan: number, contentSpan: number): number | null {
  const trimmed = token.trim().toLowerCase()
  const free = containerSpan - contentSpan
  if (trimmed.startsWith('calc(') && trimmed.endsWith(')')) {
    return parseCalcExpression(trimmed.slice(5, -1), free)
  }
  return parseLengthTerm(trimmed, free)
}

function parsePositionAxis(
  token: string,
  containerSpan: number,
  contentSpan: number,
  axis: 'x' | 'y',
): number | null {
  const trimmed = token.trim().toLowerCase()
  const free = containerSpan - contentSpan
  const map = axis === 'x' ? X_KEYWORDS : Y_KEYWORDS
  const keyword = map.get(trimmed)
  if (keyword !== undefined) return free * keyword
  return parseAxisLength(trimmed, containerSpan, contentSpan)
}

function parseEdgeOffsetPair(
  edgeToken: string,
  offsetToken: string,
  containerW: number,
  containerH: number,
  contentW: number,
  contentH: number,
): { readonly axis: 'x' | 'y'; readonly value: number } | null {
  const edge = edgeToken.trim().toLowerCase()
  if (edge === 'left' || edge === 'right') {
    const offset = parseAxisLength(offsetToken, containerW, contentW)
    if (offset === null) return null
    const value = edge === 'left' ? offset : containerW - contentW - offset
    return { axis: 'x', value }
  }
  if (edge === 'top' || edge === 'bottom') {
    const offset = parseAxisLength(offsetToken, containerH, contentH)
    if (offset === null) return null
    const value = edge === 'top' ? offset : containerH - contentH - offset
    return { axis: 'y', value }
  }
  return null
}

function parsePair(
  xToken: string,
  yToken: string,
  containerW: number,
  containerH: number,
  contentW: number,
  contentH: number,
): readonly [number, number] | null {
  const x = parsePositionAxis(xToken, containerW, contentW, 'x')
  const y = parsePositionAxis(yToken, containerH, contentH, 'y')
  return x !== null && y !== null ? [x, y] : null
}

function parseTwoTokenPosition(
  first: string,
  second: string,
  containerW: number,
  containerH: number,
  contentW: number,
  contentH: number,
): readonly [number, number] | null {
  const t0 = first.toLowerCase()
  const t1 = second.toLowerCase()
  const swapped = (Y_KEYWORDS.has(t0) && t0 !== 'center') || (X_KEYWORDS.has(t1) && t1 !== 'center')
  return parsePair(swapped ? second : first, swapped ? first : second, containerW, containerH, contentW, contentH)
}

/**
 * Resolves CSS `object-position` (including `calc()` and 4-token edge-offset
 * syntax) to the `[x, y]` offset of the placed media box inside
 * `[containerW, containerH]`. Returns `null` for unsupported expressions.
 */
export function parseObjectPosition(
  value: string,
  containerW: number,
  containerH: number,
  contentW: number,
  contentH: number,
): readonly [number, number] | null {
  const tokens = splitTopLevelTokens(value.trim())
  if (!tokens || tokens.length === 0) return null
  if (tokens.length === 1) {
    const only = tokens[0]
    if (only === undefined) return null
    const single = only.toLowerCase()
    const isY = single === 'top' || single === 'bottom'
    return parsePair(isY ? 'center' : only, isY ? only : 'center', containerW, containerH, contentW, contentH)
  }
  if (tokens.length === 2) {
    const [first, second] = tokens
    if (first === undefined || second === undefined) return null
    return parseTwoTokenPosition(first, second, containerW, containerH, contentW, contentH)
  }
  if (tokens.length === 4) {
    const [e0, o0, e1, o1] = tokens
    if (e0 === undefined || o0 === undefined || e1 === undefined || o1 === undefined) return null
    const first = parseEdgeOffsetPair(e0, o0, containerW, containerH, contentW, contentH)
    const second = parseEdgeOffsetPair(e1, o1, containerW, containerH, contentW, contentH)
    if (!first || !second || first.axis === second.axis) return null
    return first.axis === 'x' ? [first.value, second.value] : [second.value, first.value]
  }
  return null
}

/**
 * Computes the unclipped destination placement (`dx, dy, dw, dh`) for a media
 * element inside its content box under CSS Images Level 3 `object-fit` rules.
 * Returns `null` when any input dimension is non-positive/non-finite or when
 * `objectPosition` cannot be parsed exactly.
 */
export function computeObjectFitPlacement(input: MediaFitInput): MediaPlacement | null {
  const { naturalWidth, naturalHeight, boxWidth, boxHeight, objectFit, objectPosition } = input
  if (
    !isPositiveFinite(naturalWidth) ||
    !isPositiveFinite(naturalHeight) ||
    !isPositiveFinite(boxWidth) ||
    !isPositiveFinite(boxHeight)
  ) {
    return null
  }
  const fit = objectFit.trim().toLowerCase()
  const natRatio = naturalWidth / naturalHeight
  const boxRatio = boxWidth / boxHeight
  let dw = boxWidth
  let dh = boxHeight
  if (fit === 'contain' || (fit === 'scale-down' && (naturalWidth > boxWidth || naturalHeight > boxHeight))) {
    if (natRatio > boxRatio) {
      dw = boxWidth
      dh = boxWidth / natRatio
    } else {
      dh = boxHeight
      dw = boxHeight * natRatio
    }
  } else if (fit === 'cover') {
    if (natRatio > boxRatio) {
      dh = boxHeight
      dw = boxHeight * natRatio
    } else {
      dw = boxWidth
      dh = boxWidth / natRatio
    }
  } else if (fit === 'none' || fit === 'scale-down') {
    dw = naturalWidth
    dh = naturalHeight
  } else if (fit !== 'fill') {
    return null
  }
  const pos = parseObjectPosition(objectPosition, boxWidth, boxHeight, dw, dh)
  if (!pos) return null
  return { dx: pos[0], dy: pos[1], dw, dh }
}
