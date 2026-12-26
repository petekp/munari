// snapDOM SVG size — the viewport of a capture's SVG, cut to the texels the
// raster is drawn at.
//
// The law: the SVG draws its content at the asked-for scale on both axes, and
// its last row and column of texels show the content that lies there. snapDOM
// writes a viewport of whole CSS px, so a box that ends between two of them,
// or at half a device px, was stretched to its texel count or cut short.
// Measured on m2, 2026-12-25 (gate:handoff-fidelity): at device scale 1.5 a
// 759 px Surface was drawn 1139 / 1138.5 too wide, and 3,773 px of its text
// differed from the page; at 3 a form 214.17 px tall lost the last row of its
// bottom border.
//
// Ownership: snapdom.ts decides the texels and the scale. This module only
// rewrites the root element's size.

const ROOT_ATTRIBUTES = / (?:width|height|viewBox|preserveAspectRatio)="[^"]*"/g

/**
 * The SVG data URL `url` with a viewport of `texels` that draws its content at
 * `scale` texels per CSS px. Returns `url` itself when its whole-px viewport
 * already does, or when its root is not one snapDOM writes.
 */
export function svgAtTexels(url: string, texels: readonly [number, number], scale: readonly [number, number]): string {
  const start = url.indexOf(',') + 1
  const end = url.indexOf('%3E', start) + 3
  if (end < start + 3) return url
  const tag = decodeURIComponent(url.slice(start, end))
  const [, x, y, width, height] = /^<svg [^>]*?viewBox="(\S+) (\S+) (\S+) ([^"\s]+)"/.exec(tag) ?? []
  if (!height || (Number(width) * scale[0] === texels[0] && Number(height) * scale[1] === texels[1])) return url
  const size = ` width="${texels[0]}" height="${texels[1]}" viewBox="${x} ${y} ${texels[0] / scale[0]} ${texels[1] / scale[1]}" preserveAspectRatio="none"`
  return url.slice(0, start) + encodeURIComponent(tag.replace(ROOT_ATTRIBUTES, '').replace('<svg', `<svg${size}`)) + url.slice(end)
}
