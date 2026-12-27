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
// The scale goes on the HTML, never in the viewBox: WebKit draws positioned
// HTML in a `foreignObject` without the viewBox's scale (platform.md #59), so
// Safari drew the Knobs panel at half size (2026-12-27).
//
// Ownership: snapdom.ts decides the texels and the scale. This module rewrites
// the root's size, the `foreignObject`'s box and the scale of snapDOM's own
// wrapper in it. The content stays as snapDOM wrote it.

const ROOT_ATTRIBUTES = / (?:width|height|viewBox|preserveAspectRatio)="[^"]*"/g
const FOREIGN_BOX = / (x|y|width|height)="([^"]*)"/g
const FOREIGN_OBJECT = '%3CforeignObject'
const WRAPPER = '%3C%2Fstyle%3E%3Cdiv'
const STYLE = 'style%3D%22'

/**
 * The SVG data URL `url` with a viewport of `texels` that draws its content at
 * `scale` texels per CSS px. Returns `url` itself when its whole-px viewport
 * already does, or when it is not laid out as snapDOM writes it.
 */
export function svgAtTexels(url: string, texels: readonly [number, number], scale: readonly [number, number]): string {
  const start = url.indexOf(',') + 1
  const foreign = url.indexOf(FOREIGN_OBJECT, start)
  const wrapper = url.indexOf(WRAPPER, foreign)
  const style = url.indexOf(STYLE, wrapper)
  if (foreign < 0 || wrapper < 0 || style < 0) return url
  const foreignEnd = url.indexOf('%3E', foreign) + 3
  const root = decodeURIComponent(url.slice(start, foreign))
  const [, x, y, width, height] = /^<svg [^>]*?viewBox="(\S+) (\S+) (\S+) ([^"\s]+)"/.exec(root) ?? []
  if (!height || (Number(width) * scale[0] === texels[0] && Number(height) * scale[1] === texels[1])) return url
  const size = ` width="${texels[0]}" height="${texels[1]}" viewBox="${Number(x) * scale[0]} ${Number(y) * scale[1]} ${texels[0]} ${texels[1]}"`
  const box = decodeURIComponent(url.slice(foreign, foreignEnd))
    .replace(FOREIGN_BOX, (_, name: string, value: string) => ` ${name}="${Number(value) * scale[name === 'x' || name === 'width' ? 0 : 1]}"`)
  // Important, because snapDOM's `all: initial` follows it in the attribute.
  const scaled = `transform:scale(${scale[0]},${scale[1]})!important;transform-origin:0 0!important;`
  const styleValue = style + STYLE.length
  return url.slice(0, start)
    + encodeURIComponent(root.replace(ROOT_ATTRIBUTES, '').replace('<svg', `<svg${size}`) + box)
    + url.slice(foreignEnd, styleValue) + encodeURIComponent(scaled) + url.slice(styleValue)
}
