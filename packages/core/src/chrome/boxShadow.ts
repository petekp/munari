// Box-shadow values — a CSS `box-shadow` string read into layers a Surface
// can draw.
//
// The law: a layer is an outer shadow with a readable colour; `inset` layers
// are already in the capture, and a colour this parser cannot read drops its
// layer with a warning rather than being guessed at. surfaceChrome.ts owns
// which element's shadow is measured; this module owns only the string.

export interface SurfaceShadowLayer {
  /** Horizontal offset, CSS px (positive = right, in DOM screen space). */
  x: number
  /** Vertical offset, CSS px (positive = DOWN — DOM screen space, not world). */
  y: number
  /** CSS blur radius, px. The Gaussian's σ is blur/2 (spec). */
  blur: number
  /** Spread, px — expands (or, negative, shrinks) the shadow rect. */
  spread: number
  /** sRGB 0–1 plus alpha, exactly as the page composites it. */
  color: [number, number, number, number]
}

// ── box-shadow ───────────────────────────────────────────────────────────

/** Split on commas that are not inside parentheses — `rgba(a, b, …)` safe. */
function splitLayers(text: string): string[] {
  const out: string[] = []
  let depth = 0
  let start = 0
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (ch === '(') depth++
    else if (ch === ')') depth--
    else if (ch === ',' && depth === 0) {
      out.push(text.slice(start, i))
      start = i + 1
    }
  }
  out.push(text.slice(start))
  return out.map((s) => s.trim()).filter(Boolean)
}

export function parseColor(token: string): [number, number, number, number] | null {
  // Computed style serializes sRGB colors as rgb()/rgba(); authored strings
  // may also hand us hex. Wider-gamut serializations (oklch, color(srgb …))
  // are not worth a color library here — the caller skips the layer.
  const fn = /^rgba?\(([^)]+)\)$/.exec(token)
  if (fn) {
    const parts = fn[1]!.split(/[,/]/).map((s) => s.trim()).filter(Boolean)
    if (parts.length < 3) return null
    const num = (s: string, scale: number) =>
      s.endsWith('%') ? parseFloat(s) / 100 : parseFloat(s) / scale
    const r = num(parts[0]!, 255)
    const g = num(parts[1]!, 255)
    const b = num(parts[2]!, 255)
    const a = parts[3] === undefined ? 1 : num(parts[3], 1)
    if ([r, g, b, a].some((v) => Number.isNaN(v))) return null
    return [r, g, b, a]
  }
  const hex = /^#([0-9a-f]{3,8})$/i.exec(token)
  if (hex) {
    let h = hex[1]!
    if (h.length === 3 || h.length === 4) h = [...h].map((c) => c + c).join('')
    if (h.length !== 6 && h.length !== 8) return null
    const v = (i: number) => parseInt(h.slice(i, i + 2), 16) / 255
    return [v(0), v(2), v(4), h.length === 8 ? v(6) : 1]
  }
  return null
}

/**
 * Parse a `box-shadow` value (computed or authored form) into layers.
 *
 * `inset` layers are dropped on purpose: an inset shadow paints INSIDE the
 * border box, so it is already in the rasterized texture — rendering it again
 * would double it. Layers whose color can't be read (exotic color-space
 * serializations) are dropped too, with a warning, rather than guessed at.
 */
export function parseBoxShadow(text: string): SurfaceShadowLayer[] {
  if (!text || text === 'none') return []
  const layers: SurfaceShadowLayer[] = []
  for (const seg of splitLayers(text)) {
    const tokens = seg.split(/\s+(?![^(]*\))/).filter(Boolean)
    if (tokens.some((t) => t === 'inset')) continue
    const lengths: number[] = []
    let color: [number, number, number, number] | null = null
    let badColor = false
    for (const t of tokens) {
      if (/^-?[\d.]+(px)?$/.test(t)) lengths.push(parseFloat(t))
      else {
        const c = parseColor(t)
        if (c) color = c
        else badColor = true
      }
    }
    if (lengths.length < 2) continue
    if (!color) {
      if (badColor) {
        console.warn(`[munari] parseBoxShadow: unreadable color in "${seg}" — layer skipped.`)
        continue
      }
      // No color token at all means currentColor; without an element to
      // resolve it against, black is the CSS initial ink.
      color = [0, 0, 0, 1]
    }
    layers.push({
      x: lengths[0]!,
      y: lengths[1]!,
      blur: Math.max(lengths[2] ?? 0, 0),
      spread: lengths[3] ?? 0,
      color,
    })
  }
  return layers
}

/** How far outer shadow layers reach past the box, CSS px. A blur reaches 1.5 times its radius, three standard deviations of the Gaussian the CSS spec names (half the radius). */
export const shadowReach = (layers: readonly SurfaceShadowLayer[]) =>
  layers.reduce((reach, l) => Math.max(reach, 1.5 * l.blur + l.spread + Math.max(Math.abs(l.x), Math.abs(l.y))), 0)
