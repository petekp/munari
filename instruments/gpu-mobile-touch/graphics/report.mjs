import { readFileSync } from 'node:fs'

function motion(frames, stage) {
  const gaps = []
  let down = 0
  let up = 0
  for (let i = 1; i < frames.length; i++) {
    const [at, top, current, fingers] = frames[i]
    const [before, previous, prior, wasTouching] = frames[i - 1]
    if (current !== stage || prior !== stage) continue
    const change = top - previous
    if (change > 0) down += change
    else up -= change
    if (stage !== 'touch' || fingers || wasTouching || Math.abs(change) > 0) gaps.push(at - before)
  }
  gaps.sort((a, b) => a - b)
  const percentile = (p) => (gaps.length ? Number(gaps[Math.ceil(gaps.length * p) - 1].toFixed(1)) : null)
  return {
    down,
    up,
    intervals: gaps.length,
    medianMs: percentile(0.5),
    p95Ms: percentile(0.95),
    longestMs: percentile(1),
    over50ms: gaps.filter((g) => g > 50).length,
  }
}

function pictures(images, stage, direction) {
  let motionPairs = 0
  let coveredPairs = 0
  let twoSources = 0
  let twoPictures = 0
  let allPictures = 0
  let longestGap = 0
  let pairsOver400Ms = 0
  let tooFewSharedRows = 0
  let missingGpuEvidence = 0
  const rows = new Set()
  for (let i = 1; i < images.length; i++) {
    const a = images[i - 1]
    const b = images[i]
    if (a.stage !== stage || b.stage !== stage || direction * (b.top - a.top) <= 2) continue
    motionPairs++
    longestGap = Math.max(longestGap, b.at - a.at)
    if (b.at - a.at > 400) {
      pairsOver400Ms++
      continue
    }
    const same = b.rows.flatMap((current) => {
      const previous = a.rows.find((r) => r.row === current.row)
      return previous ? [[previous, current]] : []
    })
    if (same.length < 2) {
      tooFewSharedRows++
      continue
    }
    if (same.filter(([p, c]) => c.frames > p.frames).length >= 2) twoSources++
    const witnessed = same.filter(
      ([p, c]) =>
        p.scene && c.scene && p.id === p.row + 1 && c.id === c.row + 1 && p.code !== null && c.code !== null,
    )
    if (witnessed.length < 2) {
      missingGpuEvidence++
      continue
    }
    coveredPairs++
    const advance = witnessed.filter(([p, c]) => c.code !== p.code && c.frames > p.frames)
    if (advance.length >= 2) twoPictures++
    if (advance.length === same.length) allPictures++
    for (const [, c] of advance) rows.add(c.row + 1)
  }
  return {
    motionPairs,
    coveredPairs,
    twoSources,
    twoPictures,
    allPictures,
    pairsOver400Ms,
    tooFewSharedRows,
    missingGpuEvidence,
    longestGap: Math.round(longestGap),
    cards: [...rows].sort((a, b) => a - b),
  }
}

export function summarize(data) {
  const stages = Object.fromEntries(
    ['pace', 'pixels', 'touch'].map((stage) => {
      const metrics = motion(data.frames, stage)
      if (stage !== 'pace') {
        metrics.downVideo = pictures(data.images, stage, 1)
        metrics.upVideo = pictures(data.images, stage, -1)
      }
      return [stage, metrics]
    }),
  )
  return {
    name: data.name,
    finished: data.finished,
    options: data.options,
    context: data.context,
    fallback: data.fallback,
    statuses: data.statuses,
    events: data.events,
    errors: data.errors,
    gpuErrors: data.gpuErrors,
    sampledOut: data.sampledOut,
    touchCount: data.touchCount,
    stages,
  }
}

if (import.meta.main)
  console.log(JSON.stringify(summarize(JSON.parse(readFileSync(process.argv[2], 'utf8'))), null, 2))
