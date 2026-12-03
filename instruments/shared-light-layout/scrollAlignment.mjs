import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { setTimeout as pause } from 'node:timers/promises'
import puppeteer from 'puppeteer-core'
import { createScreencastRecorder, scoreScreencast } from '../screencastRecording.ts'
import { requireChrome } from '../findChrome.mjs'
import { WEBGPU_CHROME_ARGS } from '../webgpuChrome.mjs'

const [origin, output, engine = 'snapdom'] = process.argv.slice(2)
assert.ok(
  origin && output && ['snapdom', 'html-in-canvas'].includes(engine),
  'Pass the layout origin, result directory and capture engine',
)
mkdirSync(output, { recursive: true })
const width = 402,
  height = 654

function installReferences() {
  const list = document.getElementById('studio-scroll')
  const ids = ['take-1', 'waveform', 'settings']
  const headings = ['Takes', 'Take editor', 'Inspector']
  const headingColors = [
    [250, 5, 115],
    [190, 5, 255],
    [255, 15, 220],
  ]
  const surfaceColors = [
    [4, 245, 165],
    [0, 230, 245],
    [220, 245, 5],
  ]
  const parts = []
  const studio = list.querySelector('.studio')
  studio.style.position = 'relative'
  const ruler = document.createElement('canvas')
  ruler.width = 6
  ruler.height = Math.ceil(studio.getBoundingClientRect().height)
  Object.assign(ruler.style, {
    position: 'absolute',
    left: '0',
    top: '0',
    width: '6px',
    height: ruler.height + 'px',
    pointerEvents: 'none',
  })
  const rulerInk = ruler.getContext('2d')
  for (let i = 0; i * 16 < ruler.height; i++) {
    const rgb = [i % 5, Math.floor(i / 5) % 5, Math.floor(i / 25) % 5].map((v) => 24 + 48 * v)
    rulerInk.fillStyle = 'rgb(' + rgb.join(' ') + ')'
    rulerInk.fillRect(0, i * 16, 6, 16)
  }
  studio.append(ruler)
  const rulerBox = ruler.getBoundingClientRect()
  const marker = (element, left, top, rgb) => {
    const child = document.createElement('i')
    Object.assign(child.style, {
      position: 'absolute',
      left: left + 'px',
      top: top + 'px',
      width: '24px',
      height: '8px',
      pointerEvents: 'none',
      background: 'rgb(' + rgb.join(' ') + ')',
    })
    child.setAttribute('aria-hidden', 'true')
    element.append(child)
    return child
  }
  for (const [i, id] of ids.entries()) {
    const title = [...list.querySelectorAll('.column > h2')].find((el) => el.textContent === headings[i])
    const source = window.layoutTest.original(id, 'h3,button,input').closest('[data-content]')
    const slot = list.querySelector('[data-part="' + id + '"]')
    title.style.position = 'relative'
    const native = marker(title, 86, 5, headingColors[i])
    const captured = marker(source, 18, 6, surfaceColors[i])
    const titleRect = native.getBoundingClientRect(),
      card = slot.getBoundingClientRect()
    parts.push({
      id,
      slot,
      native,
      captured,
      geometry: {
        id,
        headingColor: headingColors[i],
        surfaceColor: surfaceColors[i],
        headingX: titleRect.left + titleRect.width / 2,
        surfaceX: card.left + 30,
        gap: card.top + 10 - (titleRect.top + 4),
        headingY: titleRect.top + 4 + list.scrollTop,
        surfaceY: card.top + 10 + list.scrollTop,
      },
    })
  }
  const samples = []
  function track(at) {
    samples.push({
      at,
      top: list.scrollTop,
      rows: parts.map((p) => ({
        id: p.id,
        title: p.native.getBoundingClientRect().top + 4,
        surface: p.slot.getBoundingClientRect().top + 10,
      })),
    })
    if (samples.length < 4000) requestAnimationFrame(track)
  }
  requestAnimationFrame(track)
  window.scrollAlignment = { parts, samples, events: [] }
  return {
    width: innerWidth,
    height: innerHeight,
    maxScroll: list.scrollHeight - list.clientHeight,
    clipTop: list.getBoundingClientRect().top,
    clipBottom: list.getBoundingClientRect().bottom,
    rulerX: rulerBox.x + 3,
    rulerTop: rulerBox.top + list.scrollTop,
    geometry: parts.map((p) => p.geometry),
  }
}

function markerScorer(_reference, spec) {
  const rulerPosition = (image) => {
    const sx = image.width / spec.width,
      sy = image.height / spec.height
    const data = image.ctx.getImageData(Math.round(spec.rulerX * sx), 0, 1, image.height).data
    const origins = []
    let last = -1,
      first = 0
    for (let y = Math.ceil((spec.clipTop + 2) * sy); y < Math.floor((spec.clipBottom - 2) * sy); y++) {
      const rgb = [0, 1, 2].map((k) => data[4 * y + k])
      const digits = rgb.map((c) => Math.round((c - 24) / 48))
      const known = digits.every((v, k) => v >= 0 && v <= 4 && Math.abs(rgb[k] - (24 + 48 * v)) <= 12)
      const code = known ? digits[0] + 5 * digits[1] + 25 * digits[2] : -1
      if (code === last) continue
      if (last >= 0 && (y - first) / sy >= 14 && (y - first) / sy <= 17)
        origins.push((first + y) / (2 * sy) - (last + 0.5) * 16)
      first = y
      last = code
    }
    origins.sort((a, b) => a - b)
    if (origins.length < 3 || origins.at(-1) - origins[0] > 2) return null
    return spec.rulerTop - origins[Math.floor(origins.length / 2)]
  }
  const center = (image, x, color) => {
    const sx = image.width / spec.width,
      sy = image.height / spec.height
    const laneWidth = Math.max(1, Math.round(10 * sx)),
      left = Math.round(x * sx - laneWidth / 2)
    const { data } = image.ctx.getImageData(left, 0, laneWidth, image.height)
    const bands = []
    let first = -1
    for (
      let y = Math.ceil(spec.clipTop * sy);
      y <= Math.min(image.height, Math.floor(spec.clipBottom * sy));
      y++
    ) {
      let count = 0
      for (let j = 0; j < laneWidth; j++) {
        const at = 4 * (y * laneWidth + j)
        if (color.every((v, k) => Math.abs(data[at + k] - v) < 32)) count++
      }
      if (count >= 0.7 * laneWidth) {
        if (first < 0) first = y
      } else if (first >= 0) {
        if ((y - first) / sy >= 6) bands.push((first + y - 1) / (2 * sy))
        first = -1
      }
    }
    return bands.length === 1 ? bands[0] : null
  }
  return {
    inspect(image) {
      return {
        top: rulerPosition(image),
        marks: spec.geometry.map((g) => ({
          id: g.id,
          title: center(image, g.headingX, g.headingColor),
          card: center(image, g.surfaceX, g.surfaceColor),
        })),
      }
    },
    summarize: () => null,
  }
}

async function touch(client, direction) {
  const start = direction > 0 ? 530 : 180
  const point = (i) => ({ x: 5, y: start - direction * i * 16 })
  await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point(0)] })
  for (let i = 1; i <= 12; i++) {
    await client.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [point(i)] })
    await pause(18)
  }
  await pause(85)
  await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await pause(80)
}

function rulerErrors(rows, spec) {
  const seen = rows.filter((row) => row.top !== null)
  const positions = Object.fromEntries(
    ['title', 'card'].map((key) => [key, { count: 0, over3: 0, max: 0, missing: 0 }]),
  )
  for (const row of seen) {
    for (const mark of row.marks) {
      const reference = spec.geometry.find((item) => item.id === mark.id)
      for (const [key, anchor] of [
        ['title', reference.headingY],
        ['card', reference.surfaceY],
      ]) {
        const expected = anchor - row.top
        const stats = positions[key]
        if (mark[key] === null) {
          if (expected >= spec.clipTop + 7 && expected <= spec.clipBottom - 7) stats.missing++
          continue
        }
        const absolute = Math.abs(mark[key] - expected)
        stats.count++
        stats.max = Math.max(stats.max, absolute)
        if (absolute > 3) stats.over3++
      }
    }
  }
  return {
    readable: seen.length,
    range: seen.length ? Math.max(...seen.map((s) => s.top)) - Math.min(...seen.map((s) => s.top)) : null,
    ...positions,
  }
}
function analyze(rows, spec, events) {
  const phases = {}
  for (const [i, event] of events.entries()) {
    const end = events[i + 1]?.at ?? Infinity
    const captured = rows.filter((r) => r.at >= event.at && r.at < end)
    const pairs = [],
      missing = []
    let skipped = 0
    for (const [j, r] of captured.entries()) {
      const prev = captured[j - 1]
      if (prev?.frame !== null && prev?.frame !== undefined && r.frame !== null)
        skipped += Math.max(0, r.frame - prev.frame - 1)
      for (const item of r.marks) {
        const g = spec.geometry.find((v) => v.id === item.id)
        if (item.title === null) continue
        const expected = item.title + g.gap
        if (expected < spec.clipTop + 6 || expected > spec.clipBottom - 6) continue
        if (item.card === null) {
          missing.push({ id: item.id, frame: r.frame })
          continue
        }
        const error = item.card - expected
        pairs.push({ id: item.id, frame: r.frame, error })
      }
    }
    phases[event.name] = {
      images: captured.length,
      skipped,
      pairs: pairs.length,
      missing: missing.length,
      over3: pairs.filter((p) => Math.abs(p.error) > 3).length,
      min: pairs.length ? Math.min(...pairs.map((p) => p.error)) : null,
      max: pairs.length ? Math.max(...pairs.map((p) => p.error)) : null,
      ruler: rulerErrors(captured, spec),
    }
  }
  return phases
}
const browser = await puppeteer.launch({
  executablePath: requireChrome(),
  headless: true,
  args: [
    ...WEBGPU_CHROME_ARGS,
    (engine === 'snapdom' ? '--disable-features=' : '--enable-features=') + 'CanvasDrawElement',
    '--disable-backgrounding-occluded-windows',
    '--disable-renderer-backgrounding',
    '--ignore-gpu-blocklist',
  ],
})
try {
  for (const mode of ['native', 'stationary', 'shared']) {
    const page = await browser.newPage()
    let rec
    try {
      await page.setViewport({ width, height, deviceScaleFactor: 3, isMobile: true, hasTouch: true })
      const target = new URL(origin)
      target.search = new URLSearchParams({
        mode: mode === 'native' ? 'native' : 'glass',
        canvas: mode === 'stationary' ? 'stationary' : 'shared',
        engine,
      }).toString()
      await page.goto(target.href, { waitUntil: 'domcontentloaded' })
      await page.waitForFunction(
        (native) =>
          window.layoutTest?.original('settings', 'input') &&
          (native || window.layoutTest.diagnostics().accepted.includes('waveform')),
        { timeout: 26000 },
        mode === 'native',
      )
      const spec = await page.evaluate(installReferences)
      await page.evaluate(() => window.layoutTest.settle())
      rec = await createScreencastRecorder(page, {
        format: 'png',
        everyNthFrame: 1,
        maxWidth: 430,
        maxHeight: 900,
      })
      await rec.start()
      await page.waitForFunction(() => window.__screencastClock.current() !== null)
      const phase = (label) =>
        page.evaluate(
          (label) =>
            window.scrollAlignment.events.push({
              name: label,
              at: performance.now(),
              frame: window.__screencastClock.current(),
            }),
          label,
        )
      await phase('rest')
      await pause(180)
      await phase('jumps')
      await page.evaluate(async () => {
        const list = document.getElementById('studio-scroll')
        const max = list.scrollHeight - list.clientHeight
        const wait = () => new Promise((r) => requestAnimationFrame(r))
        for (const top of [max / 2, max, Math.max(0, max - 160), 0, 78, 0, 78, 0]) {
          await wait()
          list.scrollTop = Math.round(top)
          for (let i = 0; i < 5; i++) await wait()
        }
      })
      await phase('after-jumps')
      await pause(180)
      const client = await page.createCDPSession()
      await phase('touch-forward')
      await touch(client, 1)
      await touch(client, 1)
      await phase('touch-back')
      await touch(client, -1)
      await touch(client, -1)
      await phase('settled')
      await pause(230)
      await phase('fault')
      await page.evaluate(() => {
        document.getElementById('studio-scroll').scrollTop = 0
        window.scrollAlignment.parts[0].captured.style.top = '22px'
      })
      await pause(450)
      const end = await page.evaluate(() => performance.timeOrigin + performance.now())
      const capture = await rec.stop({ through: end, timeoutMs: 4000 })
      const scored = await scoreScreencast(page, capture, { context: spec, createScorer: markerScorer })
      const details = await page.evaluate(() => ({
        events: window.scrollAlignment.events,
        clock: performance.timeOrigin,
        samples: window.scrollAlignment.samples,
        errors: window.layoutTest.diagnostics().errors,
        engine: window.layoutTest.result.engine,
      }))
      const rows = scored.rows.map((row) => ({
        index: row.index,
        frame: row.pageFrame,
        at: row.t - details.clock,
        top: row.value?.top ?? null,
        marks: row.value?.marks ?? [],
      }))
      const phases = analyze(rows, spec, details.events)
      writeFileSync(
        path.join(output, engine + '-' + mode + '.json'),
        JSON.stringify({ mode, engine, spec, ...details, rows, phases }),
      )
      const motion = rows.filter(
        (r) =>
          r.top !== null &&
          r.at >= details.events.find((e) => e.name === 'jumps').at &&
          r.at < details.events.find((e) => e.name === 'settled').at,
      )
      const mismatches = motion
        .flatMap((row) =>
          row.marks.flatMap((mark) => {
            if (mark.card === null) return []
            const reference = spec.geometry.find((g) => g.id === mark.id)
            return [{ row, id: mark.id, error: mark.card - (reference.surfaceY - row.top) }]
          }),
        )
        .sort((a, b) => Math.abs(b.error) - Math.abs(a.error))
      assert.ok(mismatches.length > 0, 'The native scroll ruler was unreadable')
      const worst = capture.frames.find((f) => f.index === mismatches[0].row.index)
      writeFileSync(path.join(output, engine + '-' + mode + '-largest.png'), Buffer.from(worst.data, 'base64'))
      const firstJump = motion.find((row) => Math.abs(row.top - Math.round(spec.maxScroll / 2)) < 2)
      if (firstJump) {
        const waveform = spec.geometry.find((g) => g.id === 'waveform')
        const returned = motion.find(
          (row) =>
            row.index > firstJump.index &&
            Math.abs(row.top - firstJump.top) < 1 &&
            row.marks.some(
              (mark) =>
                mark.id === 'waveform' &&
                mark.card !== null &&
                Math.abs(mark.card - (waveform.surfaceY - row.top)) <= 2,
            ),
        )
        for (const [suffix, row] of [
          ['jump', firstJump],
          ['same-position', returned],
        ]) {
          if (row) {
            const image = capture.frames.find((f) => f.index === row.index)
            writeFileSync(
              path.join(output, engine + '-' + mode + '-' + suffix + '.png'),
              Buffer.from(image.data, 'base64'),
            )
          }
        }
      }
      assert.ok(phases.rest.pairs > 0 && phases.rest.over3 === 0, 'No aligned initial heading and card')
      assert.ok(
        phases.fault.max >= 14 && phases.fault.max <= 18,
        'The deliberate 16 px displacement was not observed',
      )
      assert.deepEqual(details.errors, [])
      if (mode !== 'stationary') {
        for (const name of ['jumps', 'touch-forward', 'touch-back']) {
          const phase = phases[name]
          assert.ok(
            phase.ruler.readable === phase.images && phase.ruler.range > 60 && phase.pairs > 0,
            'Missing scroll observations in ' + name,
          )
          assert.ok(
            phase.over3 === 0 && phase.missing === 0 && phase.ruler.card.max <= 3 && phase.ruler.title.max <= 3,
            'Recorded title and material separated in ' + name,
          )
        }
      }
      console.log(JSON.stringify({ mode, engine, phases }))
    } finally {
      await rec?.dispose()
      await page.close()
    }
  }
} finally {
  await browser.close()
}
