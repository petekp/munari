// Ink mask — the headline's exact glyphs, rendered off the page as a distance
// field the light shader samples.
//
// The law: these pixels never appear on screen. Rects are stored relative
// to an anchor element, not the viewport, so scrolling moves the mask's
// frame per frame without repainting it. The packed distances leave as raw
// bytes, never through a canvas: a 2D canvas stores premultiplied pixels.
//
// Fault: the lamp spike measured in viewport coordinates on a page that
// never scrolled. The overview scrolls, and the first attempt at reusing the
// spike put the headline's shadow two screens away from the headline.
//
// Ownership: this module owns the offscreen canvas and reading the headline
// into it. LightLamp.tsx owns when to rebuild and how the pixels
// reach the shader. lightShadowMaterial.ts owns what the channels mean.

import { applyTextSettings, attachTextCanvas, readTextSettings, type TextSettings } from '../../lib/textCanvas'
import { packShadowDistances, shadowDistances } from './lightShadowField'

const INK_MARGIN = 40
const MAX_PIXEL_RATIO = 2

interface AnchoredRect {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

export interface Mask {
  /** RGBA bytes: a signed distance in RG, 16 bits. */
  readonly data: Uint8Array
  readonly width: number
  readonly height: number
  /** The area the pixels cover, in CSS px relative to the anchor's box. */
  readonly rect: AnchoredRect
}

export interface InkMask extends Mask {
  readonly alpha: Uint8Array
  readonly ratio: number
}

interface LineLayout {
  readonly text: string
  readonly x: number
  readonly y: number
  readonly font: string
  readonly letterSpacing: string
  readonly lineHeight: number
  readonly settings: TextSettings
}

function pixelRatio(): number {
  return Math.min(window.devicePixelRatio, MAX_PIXEL_RATIO)
}

type Painter = CanvasRenderingContext2D
type PainterFactory = (width: number, height: number) => Painter | null

function pass(width: number, height: number, ratio: number, create: PainterFactory, paint: (context: Painter) => void): ImageData | null {
  const pixelWidth = Math.ceil(width * ratio)
  const pixelHeight = Math.ceil(height * ratio)
  const context = create(pixelWidth, pixelHeight)
  if (!context) return null
  context.save()
  context.scale(ratio, ratio)
  context.fillStyle = '#fff'
  paint(context)
  context.restore()
  return context.getImageData(0, 0, pixelWidth, pixelHeight)
}

function matchesInkPixels(previous: InkMask, image: ImageData, rect: AnchoredRect, ratio: number): boolean {
  if (previous.ratio !== ratio || previous.width !== image.width || previous.height !== image.height ||
    previous.rect.x !== rect.x || previous.rect.y !== rect.y || previous.rect.width !== rect.width || previous.rect.height !== rect.height) return false
  const alpha = previous.alpha
  for (let i = 0; i < alpha.length; i++) if (alpha[i] !== image.data[i * 4 + 3]) return false
  return true
}

/** The headline's glyph outlines as a signed distance field. */
export function buildInkMask(anchor: HTMLElement, lines: readonly HTMLElement[], previous?: InkMask): InkMask | null {
  if (lines.length === 0) return null
  const base = anchor.getBoundingClientRect()
  const rects = lines.map((line) => line.getBoundingClientRect())
  const left = Math.min(...rects.map((rect) => rect.left)) - INK_MARGIN
  const top = Math.min(...rects.map((rect) => rect.top)) - INK_MARGIN
  const width = Math.max(...rects.map((rect) => rect.right)) + INK_MARGIN - left
  const height = Math.max(...rects.map((rect) => rect.bottom)) + INK_MARGIN - top
  if (width <= 0 || height <= 0) return null

  const layout: LineLayout[] = []
  // Each styled text run owns its font and baseline. Painting a whole mixed
  // line with its parent's font puts the monospace and 3D words in wrong shadows.
  for (const line of lines) {
    const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT)
    let node: Node | null
    while ((node = walker.nextNode())) {
      if (!node.textContent?.trim() || !node.parentElement) continue
      const range = document.createRange()
      range.selectNodeContents(node)
      const rect = range.getBoundingClientRect()
      const style = getComputedStyle(node.parentElement)
      layout.push({
        text: node.textContent,
        x: rect.left - left,
        y: rect.top - top,
        font: `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`,
        letterSpacing: style.letterSpacing,
        lineHeight: rect.height,
        settings: readTextSettings(style),
      })
    }
  }
  const ratio = pixelRatio()
  const textCanvas = attachTextCanvas(anchor)
  const createText: PainterFactory = (pixelWidth, pixelHeight) => {
    textCanvas.width = pixelWidth
    textCanvas.height = pixelHeight
    return textCanvas.getContext('2d')
  }
  const paintLines = (context: Painter) => {
    context.textBaseline = 'alphabetic'
    for (const line of layout) {
      applyTextSettings(textCanvas, line.settings)
      context.font = line.font
      context.letterSpacing = line.letterSpacing
      const metrics = context.measureText(line.text)
      const baseline = line.y + (line.lineHeight + metrics.fontBoundingBoxAscent - metrics.fontBoundingBoxDescent) / 2
      context.fillText(line.text, line.x, baseline)
    }
  }
  let image: ImageData | null
  try {
    image = pass(width, height, ratio, createText, paintLines)
  } finally {
    textCanvas.remove()
  }
  if (!image) return null
  const rect = { x: left - base.left, y: top - base.top, width, height }
  // Compare the browser's actual coverage, rather than guessing which font or
  // layout changes affect it. Repeated startup/resize notifications then reuse
  // the distance field and its GPU texture without losing subtle glyph changes.
  if (previous && matchesInkPixels(previous, image, rect, ratio)) return previous
  const alpha = new Uint8Array(image.width * image.height)
  for (let i = 0; i < alpha.length; i++) alpha[i] = image.data[i * 4 + 3]!
  return {
    data: packShadowDistances(shadowDistances(image.data, image.width, image.height, ratio)),
    width: image.width,
    height: image.height,
    rect, alpha, ratio,
  }
}
