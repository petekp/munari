// Handoff lines — the line the gate prints for each judged handoff, and the
// evidence frame it writes beside the report.
//
// The law: a line states the verdict, the worst frame, every exception the
// judge applied with its count and levels, the travel into a lift's stop, the
// landing run-on, and any allowance with its decision, so a reader can check a
// verdict from the log alone. run.mjs records and judges; this module only reports.

import { writeFileSync } from 'node:fs'
import path from 'node:path'
import { TRANSFORMED_LEVELS } from './compareFrames.mjs'
import { SELECTION_EDGE_LEVELS } from './selectionEdge.ts'
import { handoffPassed } from './report.ts'
import { allowanceFor } from './allowance.ts'

// Each exception the report states: its pixel count, excepted and failing
// tallies, what it covers, and its levels (motion's vary by speed).
const EXCEPTIONS = [
  ['rampPixels', 'rampExcepted', 'onRamp', 'corner ramp px', 1],
  ['caretPixels', 'caretExcepted', 'afterField', 'px after the focused field', 1],
  ['edgePixels', 'edgeExcepted', 'onEdge', 'selection edge px', SELECTION_EDGE_LEVELS],
  ['scaledPixels', 'scaledExcepted', 'onScaled', 'scaled image px', 1],
  ['transformedPixels', 'transformedExcepted', 'onTransformed', 'transformed px', TRANSFORMED_LEVELS],
  ['motionPixels', 'motionExcepted', 'onMotion', 'moving px'],
]

export function reportRow(row, allowed, outDir, verdict) {
  if (row.error) {
    console.log(`FAIL ${row.name}: ${row.error}`)
    return
  }
  for (const [index, handoff] of row.handoffs.entries()) {
    const worst = handoff.results.reduce((best, result, i) => (result.pixels > (best?.pixels ?? -1) ? { ...result, frame: i + 1 } : best), null)
    handoff.worst = worst
    const allowance = handoff.allowance = allowanceFor(allowed, row, index)
    if (verdict === 'recording') {
      delete handoff.evidence
      console.log(`recorded ${row.name} ${handoff.label}: ${worst.pixels} px differ (max channel delta ${worst.maxDelta}), not judged on a software adapter`)
      continue
    }
    const judged = handoffPassed(handoff) ? 'pass' : 'FAIL'
    const excepted = handoff.highlightPixels === 0 ? '; the page showed no selection before the lift'
      : worst.excepted ? `; ${worst.excepted} px of selection highlight excepted` : ''
    const notes = EXCEPTIONS.filter(([pixels]) => handoff[pixels]).map(([pixels, excepted, failing, what, levels = handoff.motionLevels]) =>
      `; ${worst[excepted]} of ${handoff[pixels]} ${what} excepted at delta ${levels === 1 ? 1 : `${levels} or less`}, ${worst[failing]} differing px there`).join('')
    const stop = handoff.stop ? `; stopped after ${handoff.stop.measured} device px, ${handoff.stop.expected} ± ${handoff.stop.tolerance} expected` : ''
    const runOn = handoff.runOn ? `; ran on ${handoff.runOn.map((pair) => pair.measured).join(', ')} device px in the ${handoff.runOn.length} frames after landing, ${handoff.runOn.map((pair) => `${pair.expected} ± ${pair.tolerance}`).join(', ')} expected` : ''
    console.log(`${judged} ${row.name} ${handoff.label}: worst frame ${worst.frame} of ${handoff.results.length}, ${worst.pixels} px differ (max channel delta ${worst.maxDelta})${excepted}${notes}${stop}${runOn}${allowance ? `; allowed ${allowance.pixels ?? 'any'} px at delta ${allowance.levels} or less (decisions.md #${allowance.decision})` : ''}`)
    if (handoff.evidence) {
      // Numbered, because a case can repeat a step and its label.
      const file = path.join(outDir, `${row.name.replaceAll(/[^a-z0-9]+/gi, '-')}-${index + 1}-${handoff.label.replaceAll(' ', '-')}.png`)
      writeFileSync(file, Buffer.from(handoff.evidence, 'base64'))
      handoff.evidence = path.relative(outDir, file)
    }
  }
}
