// The cold-compile replay for the genie-first-flight probe — run after a
// load's flights and traced on traced browsers.
//
// The trace answers whether a pipeline the page creates with
// createRenderPipelineAsync compiles on a Dawn worker while the GPU process's
// main thread stays free.

import { round, roundAll, traceWindow } from './flightSummary.mjs'
import { gpuProcessBreakdown } from './traceBreakdown.ts'

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

function gpuSummary(events, window) {
  const gpu = gpuProcessBreakdown(events, window)
  return {
    syncCompile: roundAll(gpu.sync),
    syncThreads: gpu.syncThreads,
    asyncCompile: roundAll(gpu.async),
    asyncThreads: gpu.asyncThreads,
    mainLongestTaskMs: round(gpu.mainLongestTaskMs),
    mainLongestTaskInside: gpu.mainLongestTaskInside.slice(0, 6),
  }
}

const longestGap = (frames, from, to) => {
  let longest = 0
  for (let i = 1; i < frames.length; i++) if (frames[i] > from && frames[i] <= to) longest = Math.max(longest, frames[i] - frames[i - 1])
  return round(longest)
}

/** The cold-compile replay, traced from its first compile to its last. */
export async function tracedReplay(page, { traced, categories, leadMs }) {
  if (traced) await page.tracing.start({ categories })
  await sleep(leadMs)
  const run = await page.evaluate(async () => {
    const start = performance.now()
    performance.mark('ff-replay')
    const rows = (await window.__ffReplay?.()) ?? []
    return { start, end: performance.now(), rows }
  })
  await sleep(200)
  const trace = traced ? await page.tracing.stop() : null
  const frames = await page.evaluate(() => window.__ff.frames)
  const summary = { replayMs: round(run.end - run.start), longestFrameGapMs: longestGap(frames, run.start, run.end) }
  if (trace) {
    const { events, window } = traceWindow(trace, 'ff-replay', run.start, run.end)
    summary.gpu = gpuSummary(events, window)
  }
  return { rows: run.rows, summary }
}
