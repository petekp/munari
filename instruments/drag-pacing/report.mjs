// Drag-pacing report — what a run of the drag-pacing page says about each pace.
//
// A frame's trail is how many frames pass until the picture on show was made
// after the hand's last move. It counts the page's own frames, not the
// display's. Two paces are compared inside a round, because the rounds of one
// page load share that load's conditions. Several runs of one card get a 95%
// interval from widerInterval.
//
//   node instruments/drag-pacing/report.mjs <raw.json> [<raw.json> ...]
import { readFile } from 'node:fs/promises'
import { mean, median, widerInterval } from '../meanInterval.mjs'

const quantile = (values, share) => [...values].sort((a, b) => a - b)[Math.min(values.length - 1, Math.ceil(share * values.length) - 1)]

/** For each frame the hand moved in, the frames until a picture that read the page after that move was on show. */
export function trailsOf(frames) {
  return frames.flatMap((frame, i) => {
    if (!frame.moving) return []
    const at = frames.findIndex((later, j) => j >= i && later.readAt >= frame.handAt)
    return [at < 0 ? Infinity : at - i]
  })
}

export function summaryOf({ frames, moves, captures, settledMs, missedBy }) {
  const times = frames.map(({ time }) => time)
  const steps = frames.flatMap(({ moving }, i) => (i > 0 && moving ? [times[i] - times[i - 1]] : []))
  const inMotion = captures.filter(({ moving }) => moving)
  const seconds = steps.reduce((sum, step) => sum + step, 0) / 1000
  const trails = trailsOf(frames)
  const drawn = frames.filter(({ pixels }) => pixels !== null)
  const driftMs = Array.isArray(moves) && moves.length > 0 ? moves.map((m) => Math.max(0, m.deliveredAt - m.intendedAt)) : []
  return {
    trail: median(trails),
    trail95: quantile(trails, 0.95),
    within2: trails.filter((trail) => trail <= 2).length / trails.length,
    behind: median(frames.filter(({ moving }) => moving).map(({ hand, shown }) => Math.abs(hand - shown))),
    captures: inMotion.length / seconds,
    cost: inMotion.length ? median(inMotion.map((c) => c.finishedAt - c.startedAt)) : NaN,
    fps: steps.length / seconds,
    over20: steps.filter((step) => step > 20).length / steps.length,
    p99: quantile(steps, 0.99),
    settledMs,
    missedBy,
    off: drawn.length ? quantile(drawn.map(({ pixels, shown }) => Math.abs(pixels - shown)), 0.95) : NaN,
    deliveryDriftP95: driftMs.length ? quantile(driftMs, 0.95) : NaN,
    deliveryDriftMax: driftMs.length ? Math.max(...driftMs) : NaN,
  }
}

const columns = ['trail', 'trail95', 'within2', 'behind', 'captures', 'cost', 'fps', 'over20', 'p99', 'settledMs', 'missedBy', 'off', 'deliveryDriftP95', 'deliveryDriftMax']
const isShare = (name) => name === 'over20' || name === 'within2'
const text = (name, value) => value.toFixed(isShare(name) ? 3 : 1)

/** Each pace against the first one, by the difference inside each round, with a 95% interval. */
function differences(runs, arms) {
  const [first, ...others] = arms
  return others.flatMap((arm) => ['within2', 'fps', 'over20'].map((name) => {
    const loads = runs.map(({ blocks }) => {
      const rounds = [...new Set(blocks.map(({ round }) => round))]
      const valueOf = (round, of) => summaryOf(blocks.find((block) => block.round === round && block.arm === of))[name]
      return rounds.map((round) => valueOf(round, arm) - valueOf(round, first))
    })
    if (loads.flat().length < 2 || loads.length < 2) return null
    const { mean: middle, low, high, over } = widerInterval(loads)
    return `${runs[0].card} ${name}: ${arm} - ${first} = ${middle.toFixed(3)} (95% ${low.toFixed(3)} to ${high.toFixed(3)}, over ${over})`
  })).filter((line) => line !== null)
}

/** What is wrong with the library's pace on the small card. The old gap has to fail the same limit, or the run could not have seen it. */
export function paceProblems({ card, blocks }) {
  const of = (arm) => blocks.filter((block) => block.arm === arm).map(summaryOf)
  const [gap, built] = [of('gap'), of('built')]
  if (card !== 'small' || !gap.length || !built.length) return []
  const average = (summaries, name) => mean(summaries.map((summary) => summary[name]))
  const problems = []
  if (average(built, 'within2') < 0.9) problems.push(`the thumb is within 2 frames of the hand for ${average(built, 'within2').toFixed(3)} of its moves, not 0.9`)
  if (average(gap, 'within2') > 0.5) problems.push('a gap of 150 ms passes too, so this run cannot tell the paces apart')
  if (average(built, 'fps') < average(gap, 'fps') - 1) problems.push(`the scene draws ${average(built, 'fps').toFixed(1)} frames a second, and ${average(gap, 'fps').toFixed(1)} behind a gap of 150 ms`)
  if (built.some(({ missedBy }) => missedBy > 0.5)) problems.push('the last place of a drag got no picture')
  return problems
}

export function reportOf(runs) {
  const rows = []
  const lines = []
  for (const cardName of new Set(runs.map((run) => run.card))) {
    const own = runs.filter((run) => run.card === cardName)
    const blocks = own.flatMap((run) => run.blocks)
    const arms = [...new Set(blocks.map((block) => block.arm))]
    for (const arm of arms) {
      const summaries = blocks.filter((block) => block.arm === arm).map(summaryOf)
      rows.push([cardName, arm, summaries.length, ...columns.map((name) => text(name, mean(summaries.map((row) => row[name] ?? NaN))))])
    }
    lines.push(...differences(own, arms))
  }
  return [...[['card', 'arm', 'n', ...columns], ...rows].map((row) => row.join('\t')), ...lines].join('\n')
}

if (import.meta.main) console.log(reportOf(await Promise.all(process.argv.slice(2).map(async (name) => JSON.parse(await readFile(name, 'utf8'))))))
