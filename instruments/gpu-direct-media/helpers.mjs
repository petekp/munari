// Pixel capture/comparison helpers and fixture case tables for
// `probe:gpu-direct-media`.

import assert from 'node:assert/strict'

export const FAULT_PATCHES = {
  'bad-fit': [{
    probe: 'gpu-direct-media',
    file: 'packages/core/src/paint/mediaFit.ts',
    edits: [{
      marker: "  if (fit === 'contain' || (fit === 'scale-down' && (naturalWidth > boxWidth || naturalHeight > boxHeight))) {",
      replacement: '  if (false) {',
    }],
  }],
  'no-video-frames': [{
    probe: 'gpu-direct-media',
    file: 'packages/react/src/gpu/directMediaSource.ts',
    edits: [{
      marker: "const shouldRun = !disposed && inScene && !media.paused && !media.ended && 'requestVideoFrameCallback' in media",
      replacement: 'const shouldRun = false',
    }],
  }],
  'no-media-box': [{
    probe: 'gpu-direct-media',
    file: 'packages/react/src/gpu/directMediaStyle.ts',
    edits: [{
      marker: '      w: mediaRect.width * invX,\n      h: mediaRect.height * invY,',
      replacement: '      w: cssW,\n      h: cssH,',
    }],
  }],
}

export async function assertMediaInteractionAndAx(page, box, expectedClicks, expectedName, label) {
  await page.evaluate(() => window.__directMediaProbe.clearClicks())
  const cx = box.x + box.w / 2
  const cy = box.y + box.h / 2
  await page.mouse.move(cx, cy)
  await waitForFrames(page, 3)
  const cursor = await page.evaluate(([x, y]) => getComputedStyle(document.elementFromPoint(x, y)).cursor, [cx, cy])
  await page.mouse.click(cx, cy)
  await waitForFrames(page, 3)
  const clicks = await page.evaluate(() => window.__directMediaProbe.clicks())
  const ax = await page.accessibility.snapshot({ interestingOnly: label !== 'video' })
  assert.equal(cursor, 'pointer', `expected pointer cursor on lifted ${label}, got ${cursor}`)
  assert.deepEqual(clicks, expectedClicks, `expected ${expectedClicks.join('+')}, got ${JSON.stringify(clicks)}`)
  if (label === 'video') {
    const info = await page.evaluate(() => {
      const v = document.querySelector('#slot-video video')
      return {
        label: v?.getAttribute('aria-label') ?? null,
        inert: v?.closest('[inert]') !== null,
        hidden: v?.closest('[aria-hidden="true"]') !== null,
      }
    })
    assert.equal(info.label, expectedName)
    assert.equal(info.inert, false, 'lifted video must not be inside inert ancestor')
    assert.equal(info.hidden, false, 'lifted video must not be inside aria-hidden ancestor')
    assert.ok(hasAccessibleRole(ax, 'Video'), 'video node missing from full accessibility tree while lifted')
  } else {
    assert.ok(hasAccessibleName(ax, expectedName), `${label} accessible name "${expectedName}" missing while lifted`)
  }
}

export const IMG_CASES = [
  { label: 'fill', fit: 'fill', pos: '50% 50%', radius: 0, extra: {} },
  { label: 'cover', fit: 'cover', pos: '50% 50%', radius: 0, extra: {} },
  { label: 'contain', fit: 'contain', pos: '50% 50%', radius: 0, extra: {} },
  { label: 'none 20% 80%', fit: 'none', pos: '20% 80%', radius: 0, extra: {} },
  { label: 'scale-down 20% 80%', fit: 'scale-down', pos: '20% 80%', radius: 0, extra: {} },
  { label: 'none right 10px top 0', fit: 'none', pos: 'right 10px top 0', radius: 0, extra: {} },
  { label: 'none right 10px bottom 12px', fit: 'none', pos: 'right 10px bottom 12px', radius: 0, extra: {} },
  { label: 'cover r=16', fit: 'cover', pos: '20% 80%', radius: 16, extra: {} },
  { label: 'solid uniform border', fit: 'cover', pos: '50% 50%', radius: 0, extra: { border: '3px solid #f59f00' } },
]

export const REFUSED_STYLES = [
  ['box-shadow', { boxShadow: '0 8px 16px rgba(0,0,0,0.6)' }],
  ['outline', { outline: '3px solid #f00' }],
  ['background-image', { backgroundImage: 'linear-gradient(90deg, #f00, #00f)' }],
  ['backdrop-filter', { backdropFilter: 'blur(4px)' }],
  ['rotate', { rotate: '12deg' }],
  ['scale', { scale: '0.8' }],
  ['translate', { translate: '10px 6px' }],
  ['border-dashed', { border: '3px dashed #fff' }],
  ['border-dotted', { border: '3px dotted #fff' }],
  ['border-multicolor', { borderStyle: 'solid', borderWidth: '3px', borderColor: '#f00 #0f0 #00f #ff0' }],
  ['image-rendering: crisp-edges', { imageRendering: 'crisp-edges' }],
  ['corner-shape: squircle', { borderRadius: '60px', cornerShape: 'squircle' }],
  ['object-view-box', { objectViewBox: 'inset(20% 10% 0% 30%)' }],
]

export async function captureBox(page, box, dpr) {
  const b64 = await page.screenshot({ encoding: 'base64', captureBeyondViewport: false })
  return page.evaluate(
    async ({ pngB64, rect, scale }) => {
      const im = new Image()
      im.src = `data:image/png;base64,${pngB64}`
      await im.decode()
      const c = document.createElement('canvas')
      c.width = im.width
      c.height = im.height
      const ctx = c.getContext('2d')
      ctx.drawImage(im, 0, 0)
      const x = Math.round(rect.x * scale)
      const y = Math.round(rect.y * scale)
      const w = Math.round(rect.w * scale)
      const h = Math.round(rect.h * scale)
      const data = Array.from(ctx.getImageData(x, y, w, h).data)
      return { w, h, data }
    },
    { pngB64: b64, rect: box, scale: dpr },
  )
}

export function comparePixels(a, b, inset = 0) {
  let maxDiff = 0
  let over2 = 0
  let sumDiff = 0
  let count = 0
  const w = Math.min(a.w, b.w)
  const h = Math.min(a.h, b.h)
  for (let y = inset; y < h - inset; y += 1) {
    for (let x = inset; x < w - inset; x += 1) {
      const ia = (y * a.w + x) * 4
      const ib = (y * b.w + x) * 4
      const dr = Math.abs(a.data[ia] - b.data[ib])
      const dg = Math.abs(a.data[ia + 1] - b.data[ib + 1])
      const db = Math.abs(a.data[ia + 2] - b.data[ib + 2])
      const d = Math.max(dr, dg, db)
      if (d > maxDiff) maxDiff = d
      if (d > 2) over2 += 1
      sumDiff += dr + dg + db
      count += 3
    }
  }
  return { maxDiff, over2, mean: count > 0 ? +(sumDiff / count).toFixed(2) : 0 }
}

export function pixelAt(shot, x, y) {
  const i = (y * shot.w + x) * 4
  return [shot.data[i], shot.data[i + 1], shot.data[i + 2]]
}

export function centerRgb(shot) {
  return pixelAt(shot, Math.floor(shot.w / 2), Math.floor(shot.h / 2))
}

export async function waitForFrames(page, count = 2) {
  await page.evaluate(
    (n) =>
      new Promise((resolve) => {
        let left = n
        const step = () => {
          left -= 1
          if (left <= 0) resolve()
          else requestAnimationFrame(step)
        }
        requestAnimationFrame(step)
      }),
    count,
  )
}

export function hasAccessibleName(node, name) {
  if (!node) return false
  if (node.name === name) return true
  if (Array.isArray(node.children)) {
    return node.children.some((child) => hasAccessibleName(child, name))
  }
  return false
}

export function hasAccessibleRole(node, role) {
  if (!node) return false
  if (node.role === role) return true
  if (Array.isArray(node.children)) {
    return node.children.some((child) => hasAccessibleRole(child, role))
  }
  return false
}
