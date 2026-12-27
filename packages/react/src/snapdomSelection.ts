// snapDOM selection — the page's text selection drawn into a capture.
//
// The law: the highlight lies behind the text and moves no glyph. Each selected
// block of the copy gets one more background picture, an SVG as large as its
// padding box with a rectangle for each box the page fills. A block that hugs
// its text has no room for the space a selection adds at a line's end, so there
// the picture is a border image, which can lie outside the box. snapDOM's own
// `captureSelection` instead wraps the text in a span with a background, which
// covers the font box where Chrome fills the line box. It also lays a field's
// value out in the page's own DOM (snapDOM 3.10.1).
//
// Only text the page draws in another colour is wrapped, in a span that sets
// nothing but that colour. Part of a field's text cannot be wrapped and keeps
// its own colour. Author backgrounds change the border of a native field,
// so only the selected rectangles come from a second painting of it.
//
// Ownership: textSelection.ts in core reads the boxes. snapdom.ts loads this
// module for the first capture with a selection. Every write lands on the
// detached clone.

import type { SnapdomPlugin } from '@zumer/snapdom'
import type { ElementSelection, SelectedBlock } from '@munari/core'
import { hasNativeAppearance } from './nativeAppearance'

/** The boxes as an image of the block's padding box, with `margin` px more on each side. */
function pictureOf(boxes: SelectedBlock['boxes'], width: number, height: number, margin: number): string {
  const rects = boxes.map((box) => `<rect x="${box.x}" y="${box.y}" width="${box.width}" height="${box.height}" fill="${box.color}"/>`)
  const [across, down] = [width + 2 * margin, height + 2 * margin]
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${across}" height="${down}" viewBox="${-margin} ${-margin} ${across} ${down}" shape-rendering="crispEdges">${rects.join('')}</svg>`
  // snapDOM's image rewriting stops at a bare parenthesis in a data URL.
  return `url("data:image/svg+xml,${encodeURIComponent(svg).replace(/\(/g, '%28').replace(/\)/g, '%29')}")`
}

/** The value snapDOM gave the copy, whose images it has embedded, or else the page's own. */
const backgroundOf = (copy: HTMLElement, own: CSSStyleDeclaration, property: string) => copy.style.getPropertyValue(property) || own.getPropertyValue(property)

function selectionTarget(copy: HTMLElement, { element, boxes }: SelectedBlock, index: number): HTMLElement | null {
  if (!hasNativeAppearance(element, window)) return copy
  const field = element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement
  const anchor = `--munari-field-${index}`
  if (!field || !CSS.supports('position-anchor', anchor)) return null
  const layer = copy.cloneNode(true)
  if (!(layer instanceof HTMLElement)) return null
  layer.removeAttribute('id')
  layer.removeAttribute('name')
  // Only the detached SVG gets this mask. The field underneath keeps its
  // native border and focus ring, including their partially covered pixels.
  const mask = boxes.map(({ x, y, width, height }) =>
    `linear-gradient(black,black) ${x}px ${y}px / ${width}px ${height}px no-repeat padding-box`).join(',')
  layer.style.cssText += `;position:absolute;position-anchor:${anchor};inset:anchor(top) anchor(right) anchor(bottom) anchor(left);width:auto;margin:0;mask:${mask}`
  if (!layer.style.mask) return null
  const names = getComputedStyle(element).getPropertyValue('anchor-name')
  copy.style.setProperty('anchor-name', names && names !== 'none' ? `${names},${anchor}` : anchor)
  copy.after(layer)
  return layer
}

function drawBlock(copy: HTMLElement, { element, width, height, boxes }: SelectedBlock): void {
  const own = getComputedStyle(element)
  const reach = Math.ceil(Math.max(0, ...boxes.flatMap((box) => [-box.x, -box.y, box.x + box.width - width, box.y + box.height - height])))
  const isBare = own.borderWidth === '0px' && own.borderImageSource === 'none' && own.overflow === 'visible'
  if (reach > 0 && isBare) {
    copy.style.setProperty('border-image', `${pictureOf(boxes, width, height, reach)} 0 fill / 0 / ${reach}px stretch`)
    return
  }
  const picture = pictureOf(boxes, width, height, 0)
  const layers = {
    'background-image': picture,
    'background-size': `${width}px ${height}px`,
    'background-position': '0px 0px',
    'background-repeat': 'no-repeat',
    'background-origin': 'padding-box',
    'background-clip': 'border-box',
    'background-attachment': 'scroll',
    'background-blend-mode': 'normal',
  }
  for (const [property, value] of Object.entries(layers)) copy.style.setProperty(property, `${value}, ${backgroundOf(copy, own, property)}`)
}

function recolor(copies: ReadonlyMap<unknown, unknown>, { recolored }: ElementSelection): void {
  // Last first, so an earlier part of the same text keeps its offsets.
  for (const { parent, index, start, end, color } of [...recolored].reverse()) {
    const copy = copies.get(parent)
    const text = copy instanceof Element ? [...copy.childNodes].filter((node) => node instanceof Text)[index] : undefined
    if (!text || text.length < end) continue
    const selected = text.splitText(start)
    selected.splitText(end - start)
    const span = document.createElement('span')
    span.style.cssText = `all:unset;color:${color};-webkit-text-fill-color:${color}`
    selected.replaceWith(span)
    span.append(selected)
  }
}

/** Draws `selection` into one capture. Not `pure`: an unchanged tree can hold another selection. */
export function selectionPlugin(selection: ElementSelection, announce: (code: string, message: string) => void): SnapdomPlugin {
  return {
    name: 'munari-selection',
    // snapDOM 3.10.1 writes each block's own background after `afterClone`.
    beforeRender({ nodeMap }) {
      const sources = nodeMap instanceof Map ? nodeMap : new Map<unknown, unknown>()
      const copies = new Map([...sources].map(([copy, source]) => [source, copy]))
      const unpaired = selection.blocks.filter((block, index) => {
        const copy = copies.get(block.element)
        // A lifting copy replaced during the capture is recaptured anyway.
        if (!(copy instanceof HTMLElement)) return block.element.isConnected
        const target = selectionTarget(copy, block, index)
        if (target) drawBlock(target, block)
        return false
      })
      recolor(copies, selection)
      if (unpaired.length > 0) announce(
        'munari-selection-unpaired',
        `the capture holds no copy of ${unpaired.map(({ element }) => `<${element.localName}>`).join(', ')}, so the text selected there shows no highlight.`,
      )
    },
  }
}
