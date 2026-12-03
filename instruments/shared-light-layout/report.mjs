import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { scoreStops } from './lightResponse.ts'

function median(values) {
  if (!values.length) return null
  const sorted = [...values].sort((a, b) => a - b)
  return (sorted[Math.floor((sorted.length - 1) / 2)] + sorted[Math.floor(sorted.length / 2)]) / 2
}
function p95(values) {
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.ceil(sorted.length * 0.95) - 1] ?? null
}
function finiteValues(values) {
  return values.filter(Number.isFinite)
}
function timing(t) {
  return {
    block: t.block,
    mode: t.mode,
    frames: t.intervals.length,
    medianMs: median(t.intervals),
    p95Ms: p95(t.intervals),
    maxMs: Math.max(...t.intervals),
    over50: t.intervals.filter((ms) => ms > 50).length,
    gpuMedianMs: median(t.gpu.values),
    gpuP95Ms: p95(t.gpu.values),
    gpuSamples: t.gpu.values.length,
    timestamps: t.gpu.resolved,
    ...t.work,
    idle: t.idle,
    quiescent: t.quiet,
    visible: t.visible.length,
    accepted: t.accepted.length,
  }
}
function paired(a, b, metric) {
  const diff = a.map((trial) => {
    const other = b.find((t) => t.block === trial.block)
    return Number.isFinite(trial[metric]) && Number.isFinite(other?.[metric])
      ? trial[metric] - other[metric]
      : null
  })
  if (finiteValues(diff).length !== 3) return null
  const repeats = []
  for (const x of diff) for (const y of diff) for (const z of diff) repeats.push(median([x, y, z]))
  repeats.sort((x, y) => x - y)
  return {
    differences: diff,
    median: median(diff),
    repeat95: [repeats[Math.ceil(repeats.length * 0.025) - 1], repeats[Math.ceil(repeats.length * 0.975) - 1]],
  }
}
function paperOrMetalWitness(stops, viewportWidth) {
  const luminance = (row) => {
    const values = row.patch.map((pixel) => {
      const rgb = pixel.slice(0, 3).map((value) => {
        const s = value / 255
        return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
      })
      return 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]
    })
    return values.reduce((sum, v) => sum + v, 0) / values.length
  }
  const pairs = []
  for (const view of stops) {
    const [first, , right, repeat] = view.images
    for (const [leftId, rightId] of [
      ['take-1', 'settings'],
      ['title', 'take-4'],
    ]) {
      const sample = (image, id) =>
        image.rows.find((row) => row.id === id && row.scene && row.patch.every((p) => p[3] >= 200))
      const values = [first, right, repeat].map((image) => [sample(image, leftId), sample(image, rightId)])
      if (!values.every((pair) => pair.every(Boolean))) continue
      const [leftRow, rightRow] = values[0]
      if (
        leftRow.preset !== rightRow.preset ||
        leftRow.x + leftRow.w / 2 >= 0.45 * viewportWidth ||
        rightRow.x + rightRow.w / 2 <= 0.55 * viewportWidth
      )
        continue
      const [a, c, r] = values.map((pair) => pair.map(luminance))
      const leftDimmed = a[0] - c[0] > Math.abs(a[0] - r[0])
      const rightBrightened = c[1] - a[1] > Math.abs(a[1] - r[1])
      pairs.push({
        leftId,
        rightId,
        preset: leftRow.preset,
        atLeft: a,
        atRight: c,
        repeatLeft: r,
        opposite: leftDimmed && rightBrightened,
      })
    }
  }
  return pairs
}

function summarizeInteraction(report) {
  const tap = report.interaction
  if (!tap)
    return {
      outcome: report.finished ? 'no activation recorded' : 'awaiting tap',
      pointer: report.events.findLast((e) => e.name === 'mark-pointer') ?? null,
    }
  const sources = tap.startLedger
  const after = tap.endLedger
  const stableLedgers = sources.length === after.length && sources.every((s, i) => s.label === after[i]?.label)
  const uploadIds = Object.keys(tap.uploadsAfter).filter((k) => tap.uploadsAfter[k] > (tap.uploadsBefore[k] ?? 0))
  return {
    outcome:
      tap.marks === 1 && tap.pressed === 'true' && tap.before?.blue > 0 && tap.after?.green > 0
        ? 'activated'
        : 'missed or ambiguous',
    route: tap.route ?? null,
    marks: tap.marks,
    pressed: tap.pressed,
    pointer: tap.pointer,
    before: tap.before,
    after: tap.after,
    work: tap.work,
    stableLedgers,
    changedLedgers: stableLedgers
      ? sources.flatMap((s, i) =>
          s.paints !== after[i].paints ? [{ label: s.label, paints: after[i].paints - s.paints }] : [],
        )
      : null,
    uploadedCanvases: uploadIds.length,
  }
}
export function summarize(report) {
  assert.ok(
    ['layout-complete', 'awaiting-mark', 'failed'].includes(report.name),
    'Timing and pixel phases are not complete',
  )
  assert.equal(report.native.parts.length, 17)
  assert.equal(new Set(report.native.parts).size, 17)
  assert.equal(report.timings.length, 9)
  const modes = ['unlit', 'opaque', 'glass']
  const byMode = {}
  for (const mode of modes) {
    const trials = report.timings.filter((t) => t.mode === mode)
    assert.deepEqual(
      trials.map((t) => t.block),
      [1, 2, 3],
    )
    for (const t of trials) {
      assert.equal(t.fallback, false)
      assert.deepEqual(t.errors, [])
      assert.ok(t.stayedVisible && t.work.draws > 0)
    }
    byMode[mode] = trials.map(timing)
  }
  const pictures = Object.fromEntries(
    ['fault', 'opaque', 'glass'].map((mode) => [mode, scoreStops(report.views[mode], report.native.parts)]),
  )
  const faultCaught =
    pictures.fault.uncovered.length === 0 &&
    pictures.fault.misses.length === 1 &&
    pictures.fault.misses[0] === 'take-2'
  return {
    browser: report.browser,
    engine: report.engine,
    viewport: report.context,
    parts: report.native.parts,
    native: timing(report.nativeTiming),
    byMode,
    opaqueMinusUnlit: {
      gpu: paired(byMode.opaque, byMode.unlit, 'gpuMedianMs'),
      page: paired(byMode.opaque, byMode.unlit, 'p95Ms'),
    },
    glassMinusOpaque: {
      gpu: paired(byMode.glass, byMode.opaque, 'gpuMedianMs'),
      page: paired(byMode.glass, byMode.opaque, 'p95Ms'),
    },
    faultCaught,
    horizontalPairs: paperOrMetalWitness(report.views.opaque, report.context.width),
    pictures,
    completion: report.name,
    failures: report.failures,
    interaction: summarizeInteraction(report),
  }
}
if (import.meta.main)
  console.log(JSON.stringify(summarize(JSON.parse(readFileSync(process.argv[2], 'utf8'))), null, 2))
