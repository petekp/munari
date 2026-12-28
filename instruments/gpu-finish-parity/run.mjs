// Controlled side-by-side finish parity probe: compares Three.js (`@petepetrash/munari`)
// against WebGPU (`@petepetrash/munari/gpu`) across opaque & transmissive presets under both
// softbox and point lighting rigs at DPR 2, and saves side-by-side comparison PNGs. It also
// compares three.js cards that a scene places with the same cards matched to the page: a finish
// must look the same in both. Those cards are flat and face the camera, so other poses are not
// covered, and neither are the outer 2 px of each card.

import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { openLab } from '../labGate.mjs'
import { watchPageErrors } from '../pageErrors.mjs'
import { servePages } from '../fixturePage.mjs'

const here = import.meta.dirname

const DPR = 2
const VIEW_W = 1100
const VIEW_H = 760

// Levels of 255 over each card. Every finish but the three below measured at most 2.1 on average and 9 at
// the 95th percentile (M5, 2026-12-27). While /gpu lit the room's diffuse light by a guess, charcoal
// measured 6.6 on average, velvet 5.9 and the matte cards 16 to 22.
const LIMITS = { mean: 3, p95: 12 }
const WIDER_LIMITS = {
  // 3.1 and 5.
  'aluminum-blue': { mean: 5, p95: 12 },
  // 5.4 and 7: three.js bakes the studio room too sharp at medium roughness, so the room it mirrors is too bright.
  'titanium-brushed': { mean: 7, p95: 12 },
  // 7.8 and 26: three.js draws frost as dots, and /gpu draws it smooth (decisions.md #80).
  'glass-frosted': { mean: 10, p95: 32 },
}

// Of about 120,000 pixels a card, at most 8 were off by more than 1 level: the
// brushed and frosted noise rounds differently in each pose. While a scene's
// card had its rounded edge added twice, 297 to 42,201 were (m2, 2026-12-26).
const POSE_PIXEL_LIMIT = 60

function parseArgs(argv) {
  let outDir = '/tmp/munari-m2-parity'
  let baseline = false
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--baseline') baseline = true
    else if (argv[i] === '--out' && argv[i + 1]) outDir = path.resolve(process.cwd(), argv[++i])
  }
  return { outDir, baseline }
}

function makeHarnessHtml(entryFile) {
  return `<!doctype html>
<html>
<head><meta charset="utf-8"><title>Munari Finish Parity</title></head>
<body>
<div id="root"></div>
<script type="module" src="/@fs/${path.join(here, entryFile)}"></script>
</body>
</html>`
}

async function analyzeAndStitch(page, leftB64, rightB64, boxes, titles, outFile) {
  const { metrics, stitchedB64 } = await page.evaluate(
    async ({ a, b, rects, dpr, titles }) => {
      const loadImg = (src) =>
        new Promise((resolve, reject) => {
          const img = new Image()
          img.onload = () => resolve(img)
          img.onerror = reject
          img.src = `data:image/png;base64,${src}`
        })
      const [imgA, imgB] = await Promise.all([loadImg(a), loadImg(b)])
      const readPixels = (img) => {
        const c = document.createElement('canvas')
        c.width = img.width
        c.height = img.height
        const ctx = c.getContext('2d')
        ctx.drawImage(img, 0, 0)
        return { width: c.width, height: c.height, data: ctx.getImageData(0, 0, c.width, c.height).data }
      }
      const pxA = readPixels(imgA)
      const pxB = readPixels(imgB)

      const metricsOut = rects.map((box) => {
        const x0 = Math.max(0, Math.round((box.left + 2) * dpr))
        const y0 = Math.max(0, Math.round((box.top + 2) * dpr))
        const x1 = Math.min(pxA.width, Math.round((box.left + box.width - 2) * dpr))
        const y1 = Math.min(pxA.height, Math.round((box.top + box.height - 2) * dpr))
        const absDiffs = []
        let sumDiff = 0
        let sumLumaA = 0
        let sumLumaB = 0
        let maxAbsDiff = 0
        let pixelsOff = 0
        let count = 0

        for (let y = y0; y < y1; y++) {
          for (let x = x0; x < x1; x++) {
            const idx = (y * pxA.width + x) * 4
            const dr = Math.abs(pxA.data[idx] - pxB.data[idx])
            const dg = Math.abs(pxA.data[idx + 1] - pxB.data[idx + 1])
            const db = Math.abs(pxA.data[idx + 2] - pxB.data[idx + 2])
            const pxMean = (dr + dg + db) / 3
            const pxMax = Math.max(dr, dg, db)
            sumDiff += pxMean
            if (pxMax > maxAbsDiff) maxAbsDiff = pxMax
            if (pxMax > 1) pixelsOff++
            absDiffs.push(pxMean)
            sumLumaA += 0.2126 * pxA.data[idx] + 0.7152 * pxA.data[idx + 1] + 0.0722 * pxA.data[idx + 2]
            sumLumaB += 0.2126 * pxB.data[idx] + 0.7152 * pxB.data[idx + 1] + 0.0722 * pxB.data[idx + 2]
            count++
          }
        }
        absDiffs.sort((u, v) => u - v)
        const p95 = absDiffs[Math.min(absDiffs.length - 1, Math.round(0.95 * (absDiffs.length - 1)))] ?? 0
        return {
          id: box.id,
          meanAbsDiff: Number((sumDiff / Math.max(1, count)).toFixed(2)),
          p95AbsDiff: Number(p95.toFixed(2)),
          maxAbsDiff,
          pixelsOff,
          meanLumaThree: Number((sumLumaA / Math.max(1, count)).toFixed(2)),
          meanLumaGpu: Number((sumLumaB / Math.max(1, count)).toFixed(2)),
        }
      })

      const header = 48
      const gap = 16
      const c = document.createElement('canvas')
      c.width = imgA.width + imgB.width + gap
      c.height = Math.max(imgA.height, imgB.height) + header
      const ctx = c.getContext('2d')
      ctx.fillStyle = '#0f172a'
      ctx.fillRect(0, 0, c.width, c.height)
      ctx.fillStyle = '#f8fafc'
      ctx.font = 'bold 24px system-ui, sans-serif'
      ctx.fillText(titles[0], 24, 32)
      ctx.fillText(titles[1], imgA.width + gap + 24, 32)
      ctx.drawImage(imgA, 0, header)
      ctx.drawImage(imgB, imgA.width + gap, header)
      const stitched = c.toDataURL('image/png').replace(/^data:image\/png;base64,/, '')
      return { metrics: metricsOut, stitchedB64: stitched }
    },
    { a: leftB64, b: rightB64, rects: boxes, dpr: DPR, titles },
  )
  writeFileSync(outFile, Buffer.from(stitchedB64, 'base64'))
  return metrics
}

async function captureHarness(browser, url) {
  const page = await browser.newPage()
  await page.setViewport({ width: VIEW_W, height: VIEW_H, deviceScaleFactor: DPR })
  await page.setRequestInterception(true)
  page.on('request', (req) => {
    if (req.url().endsWith('/favicon.ico')) void req.respond({ status: 204, body: '' })
    else void req.continue()
  })
  const errors = watchPageErrors(page)

  try {
    await page.goto(url, { waitUntil: 'load' })
    await page.waitForFunction(() => Boolean(window.__parityReady), { timeout: 30_000 })
    const b64 = await page.screenshot({ encoding: 'base64' })
    const boxes = await page.evaluate(() => window.__parityBoxes?.() ?? [])
    const validationErrors = await page.evaluate(() => window.__parityErrors ?? [])
    const lightSweep = url.includes('__parity-gpu') ? await page.evaluate(() => window.__parityLightSweep()) : null
    const sweepErrors = await page.evaluate(() => window.__parityErrors ?? [])
    assert.deepEqual(errors, [], `${url} errors: ${errors.join('; ')}`)
    assert.deepEqual(validationErrors, [], `${url} WebGPU validation errors: ${validationErrors.join('; ')}`)
    assert.deepEqual(sweepErrors, [], `${url} WebGPU validation errors after the light moved: ${sweepErrors.join('; ')}`)
    return { b64, boxes, lightSweep }
  } finally {
    await page.close()
  }
}

const { outDir, baseline } = parseArgs(process.argv.slice(2))
mkdirSync(outDir, { recursive: true })

const { server, baseUrl, browser } = await openLab({
  deviceScaleFactor: DPR,
  server: { fs: { strict: false } },
  plugins: [
    servePages('munari-finish-parity-html', {
      '/__parity-three.html': makeHarnessHtml('ThreeParity.tsx'),
      '/__parity-gpu.html': makeHarnessHtml('GpuParity.tsx'),
    }),
  ],
})

try {
  const report = { gate: 'gpu-finish-parity', baseline, rigs: {} }
  const helperPage = await browser.newPage()

  for (const rig of ['softbox', 'point']) {
    const three = await captureHarness(browser, `${baseUrl}/__parity-three.html?rig=${rig}`)
    const gpu = await captureHarness(browser, `${baseUrl}/__parity-gpu.html?rig=${rig}`)

    assert.equal(three.boxes.length, 13, `Expected 13 Three preset boxes, got ${three.boxes.length}`)
    assert.equal(gpu.boxes.length, 13, `Expected 13 GPU preset boxes, got ${gpu.boxes.length}`)
    for (let i = 0; i < three.boxes.length; i++) {
      const box = three.boxes[i]
      const gBox = gpu.boxes[i]
      assert.equal(box.id, gBox.id, `Preset order mismatch: ${box.id} vs ${gBox.id}`)
      assert.ok(
        Math.abs(box.left - gBox.left) <= 1 && Math.abs(box.top - gBox.top) <= 1,
        `Box alignment mismatch on ${box.id}: ${JSON.stringify(box)} vs ${JSON.stringify(gBox)}`,
      )
    }

    const stitchedPath = path.join(outDir, `parity-${rig}.png`)
    const metrics = await analyzeAndStitch(helperPage, three.b64, gpu.b64, three.boxes, [`Three.js Reference (${rig})`, `WebGPU Runtime (${rig})`], stitchedPath)

    if (!baseline) {
      assert.ok(gpu.lightSweep.renders > 0, `${rig}: no frame drew while the light moved`)
      assert.equal(gpu.lightSweep.idleRenders, 0, `${rig}: expected 0 idle renders, got ${gpu.lightSweep.idleRenders}`)
      for (const m of metrics) {
        const limits = WIDER_LIMITS[m.id] ?? LIMITS
        assert.ok(
          m.meanAbsDiff <= limits.mean,
          `${rig}/${m.id}: meanAbsDiff ${m.meanAbsDiff} exceeded ${limits.mean} (${JSON.stringify(m)})`,
        )
        assert.ok(
          m.p95AbsDiff <= limits.p95,
          `${rig}/${m.id}: p95AbsDiff ${m.p95AbsDiff} exceeded ${limits.p95} (${JSON.stringify(m)})`,
        )
      }
    }

    const matched = await captureHarness(browser, `${baseUrl}/__parity-three.html?rig=${rig}&pose=page`)
    const placed = await captureHarness(browser, `${baseUrl}/__parity-three.html?rig=${rig}&pose=scene`)
    assert.equal(matched.boxes.length, 16, `Expected 16 cards matched to the page, got ${matched.boxes.length}`)
    assert.deepEqual(placed.boxes, matched.boxes, 'The scene cards must cover the page cards')
    const posePath = path.join(outDir, `pose-${rig}.png`)
    const poseMetrics = (await analyzeAndStitch(helperPage, matched.b64, placed.b64, matched.boxes, [`Matched to the page (${rig})`, `Placed by the scene (${rig})`], posePath)).map(
      ({ id, meanAbsDiff, maxAbsDiff, pixelsOff }) => ({ id, meanAbsDiff, maxAbsDiff, pixelsOff }),
    )
    const differing = poseMetrics.filter((m) => m.pixelsOff > POSE_PIXEL_LIMIT)
    if (!baseline) assert.deepEqual(differing, [], `${rig}: a scene's card differs from the same card matched to the page`)

    report.rigs[rig] = {
      screenshot: stitchedPath,
      metrics,
      poseScreenshot: posePath,
      poseMetrics,
    }
  }

  await helperPage.close()
  console.log(JSON.stringify(report, null, 2))
} finally {
  await browser.close()
  await server.close()
}
