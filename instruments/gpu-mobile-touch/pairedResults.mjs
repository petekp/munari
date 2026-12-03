import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'

function median(values) {
  const sorted = [...values].sort((a, b) => a - b)
  return (sorted[Math.floor((sorted.length - 1) / 2)] + sorted[Math.floor(sorted.length / 2)]) / 2
}

function pairedMedian(differences) {
  assert.ok(differences.length > 0 && differences.length <= 6, 'Expected three cold blocks or six phone blocks')
  const samples = []
  const n = differences.length
  for (let sample = 0; sample < n ** n; sample++) {
    let index = sample
    const draw = Array.from({ length: n }, () => {
      const value = differences[index % n]
      index = Math.floor(index / n)
      return value
    })
    samples.push(median(draw))
  }
  samples.sort((a, b) => a - b)
  const percentile = (p) => samples[Math.ceil(samples.length * p) - 1]
  return {
    differences,
    median: median(differences),
    observed: [samples[0], samples.at(-1)],
    repeatInterval95: [percentile(0.025), percentile(0.975)],
  }
}

function tripTiming(data) {
  const delta = data.frames
    .slice(1)
    .map((f, i) => f[0] - data.frames[i][0])
    .sort((a, b) => a - b)
  return {
    median: median(delta),
    p95: delta[Math.ceil(delta.length * 0.95) - 1],
    worst: delta.at(-1),
    over25: delta.filter((v) => v > 25).length,
    over50: delta.filter((v) => v > 50).length,
    intervals: delta.length,
    movingPlayers: data.endCounters.filter((n, i) => n > data.startCounters[i]).length,
    draws: data.renderCount,
  }
}

function pixelPairs(data, direction) {
  const expected = data.mode === 'amber' ? 'amber' : 'blue'
  let motion = 0,
    eligible = 0,
    correct = 0
  for (let i = 1; i < data.pictures.length; i++) {
    const a = data.pictures[i - 1],
      b = data.pictures[i]
    if (direction * (b.top - a.top) <= 2) continue
    motion++
    if (b.at - a.at > 400) continue
    const shared = b.rows.flatMap((current) => {
      const previous = a.rows.find((p) => p.row === current.row)
      return previous ? [[previous, current]] : []
    })
    if (shared.length < 2) continue
    eligible++
    const changing = shared.filter(
      ([p, c]) =>
        p.color === expected &&
        c.color === expected &&
        p.code !== null &&
        c.code !== null &&
        p.code !== c.code &&
        c.source > p.source,
    )
    if (changing.length >= 2) correct++
  }
  return { motion, eligible, correct }
}

export function summarizeComparison(record) {
  assert.equal(record.name, 'comparison-complete')
  assert.equal(record.finished, true)
  assert.equal(record.trials.length, 21)
  const modes = ['native', 'identity', 'amber']
  const blocks = []
  const timings = record.trials.filter((t) => t.measure === 'timing')
  const signature = (t) => JSON.stringify([t.data.viewport, t.data.outputSize, t.data.distance])
  const sameGeometry = record.trials.every((t) => signature(t) === signature(timings[0]))
  assert.ok(sameGeometry, 'Viewport, output size or scroll distance changed between arms')
  for (const [index, trial] of record.trials.entries()) {
    const { mode, data } = trial
    const expected = record.schedule[index]
    assert.deepEqual([mode, trial.block, trial.measure], [expected.mode, expected.block, expected.measure])
    assert.equal(data.mode, mode)
    assert.equal(data.verify, trial.measure === 'pixels')
    assert.equal(data.videoCount, 8)
    assert.deepEqual(data.issues, [])
    assert.ok(data.secure)
    assert.ok(Math.max(...data.frames.map((f) => f[1])) >= 0.94 * data.distance && data.frames.at(-1)[1] === 0)
    if (!data.verify) assert.equal(data.pictures.length, 0)
    if (mode === 'native') assert.ok(data.renderCount === 0 && data.nativeHit)
    else assert.ok(data.adapterFallback === false && data.renderCount > 0 && data.sceneRows.some(Boolean))
  }
  for (let block = 1; block <= 6; block++) {
    const trials = timings.filter((t) => t.block === block)
    assert.deepEqual(trials.map((t) => t.mode).sort(), [...modes].sort())
    blocks.push(Object.fromEntries(trials.map((t) => [t.mode, tripTiming(t.data)])))
  }
  const orders = new Set(blocks.map((block) => Object.keys(block).join(',')))
  assert.equal(orders.size, 6, 'The timing runs must cover all six orderings')
  const byMode = Object.fromEntries(
    modes.map((mode) => [
      mode,
      Object.fromEntries(
        Object.keys(blocks[0][mode]).map((metric) => [metric, median(blocks.map((b) => b[mode][metric]))]),
      ),
    ]),
  )
  const contrasts = {}
  for (const [left, right] of [
    ['identity', 'native'],
    ['amber', 'identity'],
    ['amber', 'native'],
  ]) {
    contrasts[left + 'Minus' + right] = Object.fromEntries(
      ['median', 'p95', 'worst', 'over25', 'over50', 'draws'].map((metric) => [
        metric,
        pairedMedian(blocks.map((b) => b[left][metric] - b[right][metric])),
      ]),
    )
  }
  const visual = Object.fromEntries(
    record.trials
      .filter((t) => t.measure === 'pixels')
      .map((t) => [
        t.mode,
        {
          down: pixelPairs(t.data, 1),
          up: pixelPairs(t.data, -1),
        },
      ]),
  )
  return {
    sameGeometry,
    geometry: JSON.parse(signature(timings[0])),
    interruptions: record.interruptions,
    blocks,
    byMode,
    contrasts,
    visual,
  }
}

export function summarizeCold(directory) {
  const load = (block, policy) =>
    JSON.parse(readFileSync(path.join(directory, `${block}-${policy}.json`), 'utf8'))
  const trials = [1, 2, 3].map((block) => ({ eager: load(block, 'eager'), nearby: load(block, 'nearby') }))
  for (const [index, pair] of trials.entries()) {
    for (const [policy, trial] of Object.entries(pair)) {
      assert.equal(trial.block, index + 1)
      assert.equal(trial.policy, policy)
      assert.ok(trial.setup.secure && trial.setup.protocol === 'h2')
      assert.ok(trial.input.trusted && trial.input.checked && trial.original && trial.checked)
      assert.ok(
        trial.input.at < trial.renderer && trial.frameBefore !== null && trial.frameBefore <= trial.input.at,
      )
      assert.ok(trial.firstCheckedPixels >= trial.input.at && Number.isFinite(trial.firstEffectMs))
      assert.deepEqual(trial.errors, [])
      assert.deepEqual(trial.setup.assigned, policy === 'eager' ? [0, 1, 3, 6, 9, 13, 16] : [0, 1, 3])
      assert.deepEqual(
        trial.firstExposure.map((entry) => entry.row),
        [6, 9, 13, 16],
      )
    }
    assert.deepEqual(pair.eager.setup.bundle, pair.nearby.setup.bundle)
  }
  const metrics = ['firstEffectMs', 'feedbackMs', 'usableAt']
  const value = (trial, metric) => (metric === 'usableAt' ? trial.setup.usableAt : trial[metric])
  const byMode = {}
  for (const policy of ['eager', 'nearby']) {
    byMode[policy] = Object.fromEntries(
      metrics.map((metric) => [metric, median(trials.map((pair) => value(pair[policy], metric)))]),
    )
    byMode[policy].exposures = trials.flatMap((pair) => pair[policy].firstExposure)
  }
  const nearbyMinusEager = Object.fromEntries(
    metrics.map((metric) => [
      metric,
      pairedMedian(trials.map((pair) => value(pair.nearby, metric) - value(pair.eager, metric))),
    ]),
  )
  return { byMode, nearbyMinusEager }
}

if (import.meta.main) {
  const [kind, file] = process.argv.slice(2)
  assert.ok(file && ['comparison', 'cold'].includes(kind), 'Pass comparison <phone.json> or cold <directory>')
  const summary =
    kind === 'cold' ? summarizeCold(file) : summarizeComparison(JSON.parse(readFileSync(file, 'utf8')))
  console.log(JSON.stringify(summary, null, 2))
}
