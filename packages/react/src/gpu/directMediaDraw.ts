// Direct media 2D frame painter — draws a plain `<img>` or `<video>` with its
// root/media solid backgrounds, circular border radii, uniform solid borders,
// and device-pixel-snapped `object-fit` / `object-position` placement.
//
// Ownership: `@petepetrash/munari/gpu`; loaded lazily via `directMediaSource.ts`.

import { computeObjectFitPlacement, resolveRadii } from '@munari/core'
import type { DirectMediaElement } from './directMediaDetect'
import {
  boxInsets,
  isOpaqueOrVisibleColor,
  measureMediaBoxInRoot,
  visibleBorderColor,
} from './directMediaStyle'

export function intrinsicMediaSize(media: DirectMediaElement): readonly [number, number] {
  if (media instanceof HTMLImageElement) return [media.naturalWidth, media.naturalHeight]
  return [media.videoWidth, media.videoHeight]
}

function roundedRadii(style: CSSStyleDeclaration, w: number, h: number): [number, number, number, number] {
  return resolveRadii(
    [style.borderTopLeftRadius, style.borderTopRightRadius, style.borderBottomRightRadius, style.borderBottomLeftRadius],
    w,
    h,
  )
}

function innerRadii(
  outer: readonly [number, number, number, number],
  bT: number, bR: number, bB: number, bL: number,
): [number, number, number, number] {
  return [
    Math.max(0, outer[0] - Math.max(bT, bL)),
    Math.max(0, outer[1] - Math.max(bT, bR)),
    Math.max(0, outer[2] - Math.max(bB, bR)),
    Math.max(0, outer[3] - Math.max(bB, bL)),
  ]
}

function traceRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number, y: number, w: number, h: number,
  radii: readonly [number, number, number, number],
): void {
  if (radii[0] > 0 || radii[1] > 0 || radii[2] > 0 || radii[3] > 0) {
    ctx.roundRect(x, y, w, h, [radii[0], radii[1], radii[2], radii[3]])
  } else {
    ctx.rect(x, y, w, h)
  }
}

function paintBorderEvenOdd(
  ctx: CanvasRenderingContext2D,
  x: number, y: number, w: number, h: number,
  bT: number, bR: number, bB: number, bL: number,
  outer: readonly [number, number, number, number],
  color: string,
): void {
  if (bT <= 0 && bR <= 0 && bB <= 0 && bL <= 0) return
  if (!isOpaqueOrVisibleColor(color)) return
  ctx.save()
  ctx.fillStyle = color
  ctx.beginPath()
  traceRoundedRect(ctx, x, y, w, h, outer)
  const iw = Math.max(0, w - bL - bR)
  const ih = Math.max(0, h - bT - bB)
  if (iw > 0 && ih > 0) {
    traceRoundedRect(ctx, x + bL, y + bT, iw, ih, innerRadii(outer, bT, bR, bB, bL))
  }
  ctx.fill('evenodd')
  ctx.restore()
}

function drawPlacedMedia(
  ctx: CanvasRenderingContext2D, media: DirectMediaElement, mediaStyle: CSSStyleDeclaration,
  nw: number, nh: number, cx: number, cy: number, cw: number, ch: number, scaleX: number, scaleY: number,
): void {
  const placed = computeObjectFitPlacement({
    naturalWidth: nw, naturalHeight: nh, boxWidth: cw, boxHeight: ch,
    objectFit: mediaStyle.objectFit || 'fill', objectPosition: mediaStyle.objectPosition || '50% 50%',
  })
  if (!placed) return
  // Device-pixel snapping of unclipped dx/dy inside rect() clip matches Chrome layout (0 px diff).
  const dx = Math.round((cx + placed.dx) * scaleX) / scaleX
  const dy = Math.round((cy + placed.dy) * scaleY) / scaleY
  ctx.save()
  ctx.beginPath()
  ctx.rect(cx, cy, cw, ch)
  ctx.clip()
  ctx.imageSmoothingEnabled = mediaStyle.imageRendering !== 'pixelated'
  if (ctx.imageSmoothingEnabled && 'imageSmoothingQuality' in ctx) {
    // Chrome uses high-quality filtering when downscaling and bilinear when upscaling or 1:1.
    const isDownscale = placed.dw * scaleX < nw || placed.dh * scaleY < nh
    ctx.imageSmoothingQuality = isDownscale ? 'high' : 'low'
  }
  ctx.drawImage(media, dx, dy, placed.dw, placed.dh)
  ctx.restore()
}

export function drawDirectMediaFrame(
  ctx: CanvasRenderingContext2D,
  root: HTMLElement,
  media: DirectMediaElement,
  cssW: number,
  cssH: number,
  scaleX: number,
  scaleY: number,
): boolean {
  const [nw, nh] = intrinsicMediaSize(media)
  if (nw <= 0 || nh <= 0 || cssW <= 0 || cssH <= 0) return false
  const rootStyle = getComputedStyle(root)
  const mediaStyle = getComputedStyle(media)
  const rootIn = boxInsets(rootStyle)
  const mediaIn = boxInsets(mediaStyle)
  const rootRadii = roundedRadii(rootStyle, cssW, cssH)

  ctx.setTransform(scaleX, 0, 0, scaleY, 0, 0)
  ctx.clearRect(0, 0, cssW, cssH)

  const hasRootRadius = rootRadii.some((r) => r > 0)
  if (hasRootRadius) {
    ctx.save()
    ctx.beginPath()
    traceRoundedRect(ctx, 0, 0, cssW, cssH, rootRadii)
    ctx.clip()
  }

  if (isOpaqueOrVisibleColor(rootStyle.backgroundColor)) {
    ctx.fillStyle = rootStyle.backgroundColor
    ctx.fillRect(0, 0, cssW, cssH)
  }

  const box = measureMediaBoxInRoot(root, media, cssW, cssH, rootIn)
  const mediaRadii = roundedRadii(mediaStyle, box.w, box.h)
  const hasMediaRadius = mediaRadii.some((r) => r > 0)

  const clipsToRootInner =
    hasRootRadius ||
    (rootStyle.overflowX !== '' && rootStyle.overflowX !== 'visible') ||
    (rootStyle.overflowY !== '' && rootStyle.overflowY !== 'visible')
  if (clipsToRootInner) {
    ctx.save()
    ctx.beginPath()
    traceRoundedRect(
      ctx,
      rootIn.bL,
      rootIn.bT,
      Math.max(0, cssW - rootIn.bL - rootIn.bR),
      Math.max(0, cssH - rootIn.bT - rootIn.bB),
      innerRadii(rootRadii, rootIn.bT, rootIn.bR, rootIn.bB, rootIn.bL),
    )
    ctx.clip()
  }

  if (hasMediaRadius) {
    ctx.save()
    ctx.beginPath()
    traceRoundedRect(ctx, box.x, box.y, box.w, box.h, mediaRadii)
    ctx.clip()
  }

  if (isOpaqueOrVisibleColor(mediaStyle.backgroundColor)) {
    ctx.fillStyle = mediaStyle.backgroundColor
    ctx.fillRect(box.x, box.y, box.w, box.h)
  }

  const cx = box.x + mediaIn.bL + mediaIn.pL
  const cy = box.y + mediaIn.bT + mediaIn.pT
  const cw = Math.max(0, box.w - mediaIn.bL - mediaIn.bR - mediaIn.pL - mediaIn.pR)
  const ch = Math.max(0, box.h - mediaIn.bT - mediaIn.bB - mediaIn.pT - mediaIn.pB)
  drawPlacedMedia(ctx, media, mediaStyle, nw, nh, cx, cy, cw, ch, scaleX, scaleY)

  const mediaBorder = visibleBorderColor(mediaStyle)
  paintBorderEvenOdd(ctx, box.x, box.y, box.w, box.h, mediaIn.bT, mediaIn.bR, mediaIn.bB, mediaIn.bL, mediaRadii, mediaBorder.color)
  if (hasMediaRadius) ctx.restore()
  if (clipsToRootInner) ctx.restore()

  const rootBorder = visibleBorderColor(rootStyle)
  paintBorderEvenOdd(ctx, 0, 0, cssW, cssH, rootIn.bT, rootIn.bR, rootIn.bB, rootIn.bL, rootRadii, rootBorder.color)
  if (hasRootRadius) ctx.restore()
  return true
}
