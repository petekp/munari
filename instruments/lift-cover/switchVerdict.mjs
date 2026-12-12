// lift-cover switch verdict — what one fixture switch on gpu-studio's materials tab must show.
//
// The fixture switches to the tab, where Glass Refract sits over Backdrop Signal, and
// back. It passes only if every switch shows the served fault's case on that pair, and no
// other case before Backdrop Signal waited out the landing law's bound. Without FAULT, or
// with a fault that names no case, no case may show before that bound: the page-first
// entry lets each card land on its own, which showed landed-first in 5 of 8 cold switches
// before the landing law (decisions.md #111).
//
// A cover that begins once Backdrop Signal has waited the bound is the law releasing it,
// as #111 specifies. On a slow runner the glass can need longer: on CI (run 48849384307,
// SwiftShader, submissions 511 ms apart), video-glass held its page copy for its video and
// then lifted for more submissions, Backdrop Signal landed at 2,261 ms, and the glass
// showed landed-first for 1 submission. On m2 with Chrome on the efficiency cores under
// load, it did so in 2 of 4 cold switches (2026-12-11). Such a cover fails only when it
// outlasts the glass's lift (coverCases.ts says how long that may be). A fault whose case
// comes from its defect must show it before the bound; one that declares showsAtBound
// shows it at the bound. Each switch then waits until the Surfaces its verdict needs drew
// color, for up to LAND_DEADLINE_MS past its switch time, and fails if they did not. Every
// case is Backdrop Signal's color over the held glass, so a fault waits for Backdrop Signal;
// a run with no expected case waits for both. Under load on m2, one cold video-glass switch
// ended with the glass still preparing and passed having checked nothing, and one
// failed-glass-holds switch ended before Backdrop Signal drew at its bound.
//
// A fault or stress that declares waitOverMs needs Backdrop Signal's longest landing wait
// in each switch to reach it, in ms; one that declares waitUnderMs needs the law to have
// stopped withholding it before that far into the wait, and one that declares heldOverMs
// needs it still withheld that far in. One that declares minFrameMs needs its submissions
// at least that far apart at the median.
//
// run.mjs drives the page and drains the recorder; judgeSwitch turns one switch's drain
// into its log line and its failures.

import { COVER_CASES, BOUND_COVER_GRACE_MS, BOUND_COVER_SUBMISSIONS, caseTotals, coverEpisodes, coverWaitedOut, overlongBoundCovers, submissionsPast } from './coverCases.ts'
import { LANDING_WAIT_MS, faults } from './faults.mjs'

export const PAIR = { hidden: 'Glass Refract', cover: 'Backdrop Signal' }
// The slowest CI switch so far landed Backdrop Signal 2,261 ms into its wait, and the glass
// after it; 10 s covers frames several times slower than CI's.
export const LAND_DEADLINE_MS = 10000

const medianInterval = (times) => {
  const at = times.filter((t) => t !== undefined)
  const gaps = at.slice(1).map((t, i) => t - at[i]).sort((a, b) => a - b)
  return gaps[Math.floor(gaps.length / 2)] ?? 0
}

export function mustLand(caseId) {
  return caseId ? [PAIR.cover] : [PAIR.hidden, PAIR.cover]
}

const listWaits = (waits) => waits.map((w) => `${w.ms.toFixed(0)} ms withheld ${w.heldMs.toFixed(0)} ms${w.open ? ' (open)' : ''}`).join(', ') || 'none'

function timingFailures(label, spec, waits, frameMs) {
  const longestWait = Math.max(0, ...waits.map((w) => w.ms))
  const longestHeld = Math.max(0, ...waits.map((w) => w.heldMs))
  const failures = []
  if (spec?.minFrameMs !== undefined && frameMs < spec.minFrameMs) failures.push(`${label}: submissions ran ${frameMs.toFixed(0)} ms apart, under the ${spec.minFrameMs} ms the stress needs`)
  if (spec?.waitUnderMs !== undefined && longestHeld >= spec.waitUnderMs) failures.push(`${label}: the landing law still withheld ${PAIR.cover} ${longestHeld.toFixed(0)} ms into its wait, over ${spec.waitUnderMs} ms`)
  if (spec?.waitOverMs !== undefined && longestWait < spec.waitOverMs) failures.push(`${label}: the landing law withheld ${PAIR.cover} ${longestWait.toFixed(0)} ms, under ${spec.waitOverMs} ms`)
  if (spec?.heldOverMs !== undefined && longestHeld < spec.heldOverMs) failures.push(`${label}: the landing law withheld ${PAIR.cover} only ${longestHeld.toFixed(0)} ms into its wait, under ${spec.heldOverMs} ms`)
  return failures.map((failure) => `${failure}; its waits: ${listWaits(waits)}`)
}

function caseFailures(label, fault, spec, instances, times, endT, pair = PAIR) {
  const caseId = spec?.caseId ?? null
  const totals = caseTotals(coverEpisodes(instances, times, endT))
  const beforeBound = caseTotals(coverEpisodes(instances.filter((i) => !coverWaitedOut(i, LANDING_WAIT_MS)), times, endT))
  const boundEpisodes = coverEpisodes(instances.filter((i) => coverWaitedOut(i, LANDING_WAIT_MS)), times, endT)
  const failures = []
  if (caseId && spec.showsAtBound && totals[caseId].frames === 0) failures.push(`${label}: ${fault} did not show as ${caseId}`)
  if (caseId && !spec.showsAtBound && beforeBound[caseId].frames === 0) failures.push(`${label}: ${fault} did not show as ${caseId} before ${pair.cover} waited out the ${LANDING_WAIT_MS} ms bound`)
  const expected = caseId ? [caseId, ...(spec.alsoShows ?? [])] : []
  for (const other of COVER_CASES.filter((c) => !expected.includes(c))) {
    if (beforeBound[other].frames > 0) failures.push(`${label}: showed ${other} before ${pair.cover} waited out the ${LANDING_WAIT_MS} ms bound`)
  }
  for (const episode of overlongBoundCovers(boundEpisodes.filter((e) => !expected.includes(e.caseId)), times)) {
    failures.push(`${label}: ${pair.cover} landed at its bound and covered ${pair.hidden} as ${episode.caseId} for ${submissionsPast(episode, times, BOUND_COVER_GRACE_MS)} submissions after its first ${BOUND_COVER_GRACE_MS} ms, over the ${BOUND_COVER_SUBMISSIONS} allowed`)
  }
  return { failures, atBound: boundEpisodes.reduce((sum, episode) => sum + episode.frames, 0) }
}

// The root fixture's pair: Front Card sits above Back Card on the page and in the scene.
export const ROOT_PAIR = { hidden: 'Front Card', cover: 'Back Card' }

/**
 * One root-fixture switch: both cards lift in one commit. Without FAULT, Back Card's
 * color may not hide Front Card's page copy before Back Card waited out the landing
 * bound, and a cover the bound released may not outlast Front Card's lift; a fault that
 * names a case must show it before the bound, as on the /gpu fixture. `landed` says both
 * cards drew color in this switch within LAND_DEADLINE_MS past its switch time.
 */
export function judgeRootSwitch({ label, fault, landed, result }) {
  const spec = fault ? faults[fault] : null
  const instances = result.instances.filter((i) => i.hiddenLabel.startsWith(ROOT_PAIR.hidden) && i.coverLabel.startsWith(ROOT_PAIR.cover))
  const episodes = coverEpisodes(instances, result.times, result.endT)
  const totals = caseTotals(episodes)
  const frameMs = medianInterval(result.times)
  const cases = caseFailures(label, fault, spec, instances, result.times, result.endT, ROOT_PAIR)
  const line = `${label}: ${result.frames} submissions, median ${frameMs.toFixed(0)} ms apart; ` + COVER_CASES.map((c) => `${c} ${totals[c].episodes}/${totals[c].frames}f`).join(', ') +
    (cases.atBound ? `; ${cases.atBound} submissions covered after ${ROOT_PAIR.cover} waited out the bound` : '')
  const failures = []
  if (result.frames === 0) failures.push(`${label}: the recorder saw no submissions`)
  if (!landed) failures.push(`${label}: ${Object.values(ROOT_PAIR).join(' and ')} had not drawn color ${LAND_DEADLINE_MS} ms past the switch time, so the switch checked nothing`)
  const unranked = result.unranked.filter((pair) => pair.startsWith(ROOT_PAIR.hidden) && pair.includes(`under ${ROOT_PAIR.cover}`))
  if (unranked.length) failures.push(`${label}: ${unranked.length} covers of the pair could not be ranked`)
  failures.push(...cases.failures)
  return { line, episodes, failures }
}

// The root fixture's Split Card, one Surface with two parts. Under a fault that declares
// `splitCase`, Split Left draws over its own page copy while Split Right cannot draw yet.
export const SPLIT_PARTS = { left: 'Split Left', right: 'Split Right' }

/**
 * One switch of the root fixture with Split Card. Without such a fault, no draw may write a
 * part of Split Card while the Surface still shows its page copy, and both parts must have
 * drawn color by the time the switch is drained. `pixels` is Split Left's change from its
 * page copy, taken just after Split Card could first present; it is reported, not judged.
 */
export function judgeRootSplit({ label, fault, result, pixels }) {
  const expected = Boolean(fault && faults[fault]?.splitCase)
  const covers = result.selfCovers.filter((cover) => cover.parts.some((part) => part.startsWith('Split')))
  const seen = pixels ? `Split Left changed by up to ${pixels.max} levels at ${pixels.count} pixels` : 'Split Card never presented while Split Right was held'
  const line = `${label}: Split Card drew over its own page copy on ${covers.length} submissions; ${seen}`
  const failures = []
  for (const part of Object.values(SPLIT_PARTS)) if (!result.partsDrawn.some((drawn) => drawn.startsWith(part))) failures.push(`${label}: ${part} never drew color, so the switch checked nothing`)
  if (!pixels) failures.push(`${label}: Split Card never presented while Split Right was held, so the switch checked nothing`)
  if (expected && covers.length === 0) failures.push(`${label}: FAULT=${fault} did not draw Split Left over its own page copy`)
  if (!expected && covers.length > 0) failures.push(`${label}: Split Card drew ${covers[0].parts.join(', ')} over its own page copy on ${covers.length} submissions`)
  return { line, failures }
}

export function judgeSwitch({ label, fault, spec, landed, result }) {
  const instances = result.instances.filter((i) => i.hiddenLabel.startsWith(PAIR.hidden) && i.coverLabel.startsWith(PAIR.cover))
  const episodes = coverEpisodes(instances, result.times, result.endT)
  const totals = caseTotals(episodes)
  const waits = result.waits.filter((w) => w.label.startsWith(PAIR.cover))
  const frameMs = medianInterval(result.times)
  const cases = caseFailures(label, fault, spec, instances, result.times, result.endT)
  const line = `${label}: ${result.frames} submissions, median ${frameMs.toFixed(0)} ms apart; ` + COVER_CASES.map((c) => `${c} ${totals[c].episodes}/${totals[c].frames}f`).join(', ') +
    `; ${PAIR.cover} waited at most ${Math.max(0, ...waits.map((w) => w.ms)).toFixed(0)} ms, withheld ${Math.max(0, ...waits.map((w) => w.heldMs)).toFixed(0)} ms into it` +
    (cases.atBound ? `; ${cases.atBound} submissions covered after it waited out the bound` : '')
  const failures = []
  if (result.frames === 0) failures.push(`${label}: the recorder saw no submissions`)
  if (!landed) failures.push(`${label}: ${mustLand(spec?.caseId ?? null).join(' and ')} had not drawn color ${LAND_DEADLINE_MS} ms past the switch time, so the switch checked nothing`)
  const unranked = result.unranked.filter((pair) => pair.startsWith(PAIR.hidden) && pair.includes(`under ${PAIR.cover}`))
  if (unranked.length) failures.push(`${label}: ${unranked.length} covers of the pair could not be ranked`)
  failures.push(...timingFailures(label, spec, waits, frameMs), ...cases.failures)
  return { line, episodes, failures }
}
