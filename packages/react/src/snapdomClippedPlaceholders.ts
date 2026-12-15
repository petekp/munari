// Clipped placeholders — whether a region capture can draw the placeholder of
// every field its clip crosses. snapDOM drops `::placeholder` (platform.md
// #24), and the shim that draws it again (snapdomFieldPseudoElements.ts)
// finds a clipped field in snapDOM's copy by its id or `data-munari-anchor`,
// and throws when neither is unique in the root. The input region rasterizer
// (snapdomInputRegions.ts) asks first and takes a full capture instead.

import type { CaptureRegionOptions } from './snapdomRegionContract'

const uniqueIn = (root: Element, selector: string, matches: (node: Element) => boolean) =>
  Array.from(root.querySelectorAll(selector)).filter(matches).length === 1

/** True when the field has no placeholder, or its id or anchor is unique in the root. */
export function placeholderAnchored(root: Element, field: HTMLInputElement | HTMLTextAreaElement | null) {
  if (!field?.placeholder) return true
  const id = field.id
  const anchor = field.getAttribute('data-munari-anchor')
  return Boolean((id && uniqueIn(root, '[id]', (node) => node.id === id))
    || (anchor && uniqueIn(root, '[data-munari-anchor]', (node) => node.getAttribute('data-munari-anchor') === anchor)))
}

/** True when every field with a placeholder that the clip crosses is anchored. */
export function clippedPlaceholdersAnchored(root: Element, clip: NonNullable<CaptureRegionOptions['clip']>) {
  for (const field of root.querySelectorAll('input[placeholder],textarea[placeholder]')) {
    if (!(field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement)) continue
    const rect = field.getBoundingClientRect()
    const x = rect.x + scrollX, y = rect.y + scrollY
    if (x >= clip.x + clip.width || x + rect.width <= clip.x || y >= clip.y + clip.height || y + rect.height <= clip.y) continue
    if (!placeholderAnchored(root, field)) return false
  }
  return true
}
