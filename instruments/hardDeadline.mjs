// Hard deadline — the one limit on a whole gate or probe run, so a run that
// hangs ends with its script's name before CI's job limit ends the job.
//
// The law: a script CI runs gets a hard deadline of 1.5 times its slowest
// passing run on CI, and never under MIN_DEADLINE_S. That is the rule
// gates-and-faults.yml uses for each job's timeout-minutes. The slowest
// passes are in SLOWEST_CI_PASS_S, measured from every run's gate-results
// file. A script with no entry cannot arm a deadline, so a gate that joins
// CI brings its measurement with it: a generous estimate at first, replaced
// by the slowest pass of the three CI runs it needs before it becomes
// required. An entry is updated when its gate's run time changes. Scripts
// CI does not run keep their own deadlines.
//
// The fault: until 2026-12-21 each script set its own deadline in its own
// way, and nothing kept them above CI's run times. gate:knobs-resize takes 161–200 s on
// CI's fast runners and 232–300 s on its slow ones, and run 50714972751
// failed both attempts at its 300 s deadline, having finished its last check
// at 297.6 s. gate:lab-interactions LAB_PART=rest passed in 286 s under the
// same 300 s.
//
// HARD_DEADLINE_S=<seconds> replaces the deadline, to show that a gate stops
// and fails at it.
//
// Ownership: each gate owns its checks and the limits inside them; this
// module owns the whole-run limit and the CI measurements behind it;
// ci/attempts.mjs's --minutes stops a CI step from outside. Every step that
// sets --minutes sets it above its script's deadline, so the gate's own
// message is the one CI shows.

import path from 'node:path'
import { fileURLToPath } from 'node:url'

/** The deadline as a multiple of the slowest passing CI run: gates-and-faults.yml's rule for job limits. */
export const DEADLINE_FACTOR = 1.5

/**
 * The shortest deadline any script gets. For a gate of a few seconds, 1.5
 * times its slowest run leaves seconds of margin, which one slow launch can
 * take: gate:genie-film-reorder ran in 4.5 to 8.8 s on CI. A minute costs a
 * hung job little more.
 */
export const MIN_DEADLINE_S = 60

/**
 * Each CI-run script's slowest passing run on CI, in seconds, by its path
 * under instruments/: every passing attempt of every step that runs it,
 * fault checks included, in 248 runs of gates-and-faults, checks-and-capture
 * and plume from 2026-12-20 16:46 to 12-21 11:48 UTC, from each run's
 * results file. The branch ci-flakes-1221-diag changed stress-page and the
 * api-regressions job, so its stress-page steps and that job are left out.
 * A step that runs the script twice counts as one run. The comment names
 * the slowest step and run, then that step's passing times;
 * two ranges are two runner speed classes.
 */
export const SLOWEST_CI_PASS_S = {
  'degraded/run.mjs': 41.2, // gate:degraded, 50657999361; 29–41 s (n=70)
  'dom-surface-demand/run.mjs': 20.6, // 50657999361; 11–13 s (n=29) and 14–21 s (n=47)
  'environment-bake/run.mjs': 361.1, // probe:environment-bake, 50751913811; 189–361 s (n=57)
  'finish-body/run.mjs': 182.8, // gate:fault -- finish-body missing-last, 50714972751; 176–183 s (n=73)
  'frame-surface/run.mjs': 78.7, // gate:frame-surface, 50657999361; 61–79 s (n=86)
  'genie-drain/film-anchor-reorder.mjs': 8.8, // 50670299452; 4.5–8.8 s (n=82)
  'genie-drain/no-duplicate-drag.mjs': 29.5, // 50665414384; 17–30 s (n=80)
  'genie-drain/pose-flash.mjs': 150.2, // 50657999361; 94–150 s (n=77)
  'genie-drain/restore-flash.mjs': 73, // 50702184570; 47–73 s (n=82)
  'genie-drain/shadow-travels.mjs': 27.6, // 50657999361; 21–28 s (n=78)
  'gpu-wave3/run.mjs': 171.5, // 50717911267; 102–150 s (n=48) and 165–172 s (n=14)
  'hold-object-keys/run.mjs': 10.2, // 50759690641; 8.1–10.2 s (n=61)
  'home-stage/run.mjs': 97.2, // 50695897785; 49–80 s (n=45) and 88–97 s (n=25)
  'idle-zero/run.mjs': 93.7, // 50657999361; 91–94 s (n=83)
  // 50716905269; 161–200 s (n=35) and 232–300 s (n=36). Three attempts
  // stopped at the earlier 300 s deadline; 50714972751's had finished its
  // last check at 297.6 s, about 11 s before a passing run ends.
  'knobs-resize/run.mjs': 299.6,
  'lab-interactions/run.mjs': 286.1, // LAB_PART=rest, 50751913811; 165–286 s (n=59)
  'lifting-pointer/run.mjs': 25.6, // both of gate:lifting-pointer's runs, 50665414384; 22–26 s (n=76)
  'other-browsers/run.mjs': 120, // an estimate until CI has run it
  'no-gpu/run.mjs': 38.7, // gate:fault -- no-gpu start-refusal-unreported, 50657999361; 34–39 s (n=70)
  'plume/flow.mjs': 65.4, // MUNARI_BACKEND=webgl2, 50759690421; 44–65 s (n=81)
  'shader-compile/run.mjs': 151.9, // gate:shaders, 50759690641; 85–152 s (n=73)
  'stress-page/run.mjs': 242.6, // gate:stress-page, 50717911267; 170–183 s (n=15) and 200–243 s (n=19)
}

/** The hard deadline of the script at `script`, a path under instruments/, in seconds. */
export function hardDeadlineSeconds(script, env = process.env) {
  if (env.HARD_DEADLINE_S !== undefined) {
    const override = Number(env.HARD_DEADLINE_S)
    if (!(override > 0)) throw new Error(`HARD_DEADLINE_S must be a positive number of seconds, not ${env.HARD_DEADLINE_S}`)
    return override
  }
  const slowest = SLOWEST_CI_PASS_S[script]
  if (slowest === undefined) throw new Error(`${script} has no slowest CI pass in instruments/hardDeadline.mjs, so it has no hard deadline`)
  return Math.max(MIN_DEADLINE_S, Math.ceil(slowest * DEADLINE_FACTOR))
}

/**
 * Arms the hard deadline of the script whose `import.meta.url` is
 * `scriptUrl`. Past it, prints `<script>: hard <n> s deadline hit`, calls
 * `onHit(seconds)` to stop the browser or write a report, and exits 1.
 * Returns the timer, for `clearTimeout` once the run ends.
 */
export function armHardDeadline(scriptUrl, onHit = () => {}) {
  const script = path.relative(import.meta.dirname, fileURLToPath(scriptUrl)).split(path.sep).join('/')
  const seconds = hardDeadlineSeconds(script)
  return setTimeout(() => {
    console.error(`${script}: hard ${seconds} s deadline hit`)
    try {
      onHit(seconds)
    } finally {
      process.exit(1)
    }
  }, seconds * 1000)
}
