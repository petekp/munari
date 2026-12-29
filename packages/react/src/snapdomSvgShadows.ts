// SVG shadow redraw — a capture's SVG drawn through an `ImageBitmap` in a
// browser whose canvas misplaces the shadows inside an SVG image.
//
// The law: a shadow in a capture lies where the page draws it, at every
// scale. WebKit makes a 2D canvas ignore the transform for shadows, which is
// the rule for the canvas's own `shadowOffsetX`, and paints an SVG image into
// that same context, so the image's shadows follow it too (platform.md #61).
//
// The fault: on an iPhone, the soft shadow of Slider's thumb showed on one
// side and ended in a straight edge, and the glows on Knobs ended in boxes
// (2026-12-28). Safari 27.2 drew them upside down at 1x as well.
//
// `createImageBitmap` paints the SVG in a context without that rule. Chrome
// marks a canvas that draws such a bitmap as unreadable, so the bitmap is
// used only where a drawn test shows both the fault and the cure, and only
// for a capture that holds something the rule can move. Of the
// native controls, only the iOS switch came out different (2026-12-28).
//
// Ownership: this module decides which captures need the bitmap and makes it,
// and changes the copied shadows a bitmap does not cure. Whoever draws the
// bitmap closes it.

import type { RasterImage } from '@munari/core'
import type { SnapdomPlugin } from '@zumer/snapdom'

// A 2 px box at (1, 1), drawn at twice its size, with a hard shadow 3 px below
// it. The shadow covers rows 7 to 11, and row 9 lies in the middle of it. An
// offset that loses its scale, its sign or both leaves that row empty.
const TEST_SIZE = 12
const TEST_TEXEL = [3, 9] as const
const TEST_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="${TEST_SIZE}" height="${TEST_SIZE}"><foreignObject width="${TEST_SIZE}" height="${TEST_SIZE}"><div xmlns="http://www.w3.org/1999/xhtml" style="width:2px;height:2px;margin:1px;transform:scale(2);transform-origin:0 0;box-shadow:0 3px"/></foreignObject></svg>`

async function testShadows(): Promise<boolean> {
  const image = new Image()
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(TEST_SVG)}`
  await image.decode()
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = TEST_SIZE
  const context = canvas.getContext('2d', { willReadFrequently: true })
  if (!context) throw new Error('munari: no 2D context for the shadow test')
  const showsShadow = (source: HTMLImageElement | ImageBitmap) => {
    context.clearRect(0, 0, TEST_SIZE, TEST_SIZE)
    context.drawImage(source, 0, 0)
    return (context.getImageData(TEST_TEXEL[0], TEST_TEXEL[1], 1, 1).data[3] ?? 0) > 0
  }
  if (showsShadow(image)) return false
  const bitmap = await createImageBitmap(image)
  try {
    return showsShadow(bitmap)
  } finally {
    bitmap.close()
  }
}

let tested: Promise<boolean> | null = null
let answer: boolean | null = null

/** Whether an SVG's shadows need the bitmap here. The first call starts the drawn test, and later calls share its answer. A test that fails is run again by the next call. */
export function shadowsNeedBitmap(): Promise<boolean> {
  tested ??= testShadows().then((found) => {
    answer = found
    return found
  }, () => {
    tested = null
    return false
  })
  return tested
}

/** The drawn test while it has no answer yet, or null. A capture waits for it before it reads the page, because it cannot wait after the clone (decisions.md #62). */
export const pendingShadowTest = () => answer === null ? shadowsNeedBitmap() : null

// Read in the encoded URL, where decoding a whole capture would cost more
// than the search. snapDOM writes `none` and `initial` on plain elements. A
// nested SVG image paints into the same context, and its own markup may be
// base64, so any one counts. An iOS switch is the one native control whose own
// shadow moves. A `drop-shadow()` filter does not count: iOS turns it over in a
// bitmap (platform.md #61).
const HOLDS_SHADOW = /(?:box|text)-shadow%3A(?:%20)*(?!none|initial|unset|%20)|image%2Fsvg%2Bxml|%20switch%3D/

/** Whether the SVG capture at the data URL `url` holds something the canvas would misplace here. */
export const needsBitmap = async (url: string) => HOLDS_SHADOW.test(url) && await shadowsNeedBitmap()

// A shadow alone with its box in an opacity group shows through the box in
// WebKit's captures. A second shadow makes WebKit cut the shadows out from
// under the box, as the page does (platform.md #62).
const SHADOW_RULE = /(\bbox-shadow:\s*)(?!none|initial|unset|\s)/g
const SEE_THROUGH = /[;{\s]opacity:\s*0?\.\d/

/** Adds an invisible shadow to each shadowed box of a capture that has see-through parts, where the drawn test finds WebKit's shadow fault. */
export const separateShadowsPlugin: SnapdomPlugin = {
  name: 'munari-separate-shadows',
  pure: true,
  afterClone(context) {
    const { classCSS, clone } = context
    if (!answer || !clone || !classCSS || !SEE_THROUGH.test(classCSS)) return
    context.classCSS = classCSS.replace(SHADOW_RULE, (rule) => `${rule}0 0 transparent,`)
    // snapDOM keeps an element's own `style`, which wins over its rule. The
    // browser ignores the write where the value is a keyword such as `none`.
    for (const { style } of clone.querySelectorAll<HTMLElement>('[style*="box-shadow"]')) {
      style.setProperty('box-shadow', `0 0 transparent,${style.boxShadow}`, style.getPropertyPriority('box-shadow'))
    }
  },
}

/** Free `image` if it is a bitmap, once it is drawn or dropped. */
export function closeBitmap(image: RasterImage): void {
  if ('close' in image) image.close()
}

/**
 * What to draw for `image`, a decoded SVG capture: the image itself, or a
 * bitmap of it at its `width` and `height` where its shadows need one.
 */
export async function drawableSvg(image: HTMLImageElement): Promise<HTMLImageElement | ImageBitmap> {
  // The attribute, because reading `src` parses the whole URL again.
  if (!await needsBitmap(image.getAttribute('src') ?? '')) return image
  try {
    return await createImageBitmap(image, { resizeWidth: image.width, resizeHeight: image.height })
  } catch {
    return image
  }
}
