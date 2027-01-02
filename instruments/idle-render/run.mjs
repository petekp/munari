// Idle-render probe — what a SurfaceCanvas page costs while nobody uses it,
// and which lab scenes stop updating when their canvas draws on demand.
//
// The law: an idle page draws only the frames something asks for
// (decisions.md #87), and ambient motion that follows a rest clock stops
// asking once it rests (decisions.md #88). The fault that produced the probe:
// before #87, SurfaceCanvas defaulted to frameloop "always", and on m2 idle
// Knobs spent 904 GPU ms/s, Glass 585, Workspace 187 and Optics 45
// (2026-11-27). Whether a page pays depends on the frame loop each canvas
// actually runs, so the probe counts frames drawn rather than inferring them.
//
// The idle mode reaches the library through a Vite transform of
// SurfaceCanvas.tsx at serve time; the package source is not edited.
//   authored         each canvas keeps what its scene passes; one that passes
//                    nothing gets "demand", as shipped
//   default-always   a canvas that passes no frameloop gets "always", the
//                    default before #87
//   all-demand       every canvas gets "demand", whatever it passes
//   all-always       every canvas gets "always", whatever it passes
//
// Modes (MODE=…):
// - cost: each page in PAGES, idle for WINDOW_MS after SETTLE_MS, per mode.
//   Counts frames presented per canvas (GPUCanvasContext.getCurrentTexture
//   calls), queue submits, and animation-frame callbacks; reads main-thread
//   task time (CDP Performance.getMetrics) and CPU time per Chrome process
//   (CDP SystemInfo.getProcessInfo). GPU pass sum is the sum of every
//   SurfaceCanvas pass's timestamp-query duration (three's trackTimestamp,
//   switched on by the same transform), resolved every 250 ms; three exposes
//   durations without start/end timestamps, so overlapping tiled passes count
//   more than once (unlike passTimer.mjs). It covers SurfaceCanvas renderers
//   and the Light scene's own renderers, not Chrome's compositor. PROFILE=1 adds a 3 s CPU profile per row, after the window.
//   Rounds interleave modes and pages; every load is a new browser context.
//   about:blank is the floor.
// - activity: every lab scene with `bare`, per mode. Screenshots before and
//   after an idle window, after a pointer sweep, and after a click at the
//   centre, plus frames drawn in each phase. A scene that changes while idle
//   under all-always but not under a demand mode has stopped updating; a
//   settled frame that differs from all-always (beyond the all-always repeat)
//   is a missed final frame.
// - fixture: instruments/idle-render/fixture, a canvas with 12 cards and an
//   author's own useFrame animation, with frameloop unset and "always".
// - grid: instruments/idle-render/grid, twelve Surfaces on either entry under
//   an ancestor at a whole and a quarter pixel, in the scene and on the page,
//   each loaded with and without the page slot's device-grid hook. Counts
//   animation-frame callbacks, frames, main-thread task time and renderer
//   CPU time in the quiet window.
// - frame: the grid's twelve /gpu Surfaces with no shadow, a fading cast
//   shadow, or a bent card's silhouette shadow, at rest, drawing every frame,
//   and under a moving pointer. Counts animation-frame callbacks, frames and
//   main-thread time per second and per drawn frame, then profiles the page.
// - logo: the lab's logo page, on the page and in the scene, loaded with and
//   without the page slot's device-grid hook. Counts the hook's reads and the
//   time inside them, and main-thread task, script, style and layout time.
// - shell: demos in the site shell, with the bar's 3D wordmark and with its
//   SVG alone. Records the first frames and contexts of each load, then the
//   demo's frame cadence, main-thread time and process CPU time while the
//   wordmark is awake and while it rests.
//
// Limits: one machine (m2) and its GPU; headless Chrome at 60 Hz, which has
// no display to present to; timestamp queries add a little GPU work of their
// own and miss work outside render and compute passes; the activity sweep
// drives one pointer path and one click, so a scene can still stall on an
// interaction it does not exercise.
//
//   MODE=cost OUT=<dir> node instruments/idle-render/run.mjs
//
// HEADED=1 applies to every mode. cost, grid, frame and logo take ROUNDS, SETTLE_MS and WINDOW_MS,
// shell takes ROUNDS and WINDOW_MS, and activity takes SETTLE_MS, SCENES and MODES.
// cost also takes PAGES (lab for every scene), MODES, PROFILE=1, WAKE=1 (moves the mouse, to see ambient motion start)
// and RAF_SITES=1 (counts callbacks by module). frame takes STATES, SHADOWS and
// PROFILE_MS, logo takes VARIANTS, and shell takes DEMOS, VARIANTS and SERVE=build.


import { writeFileSync } from 'node:fs'
import path from 'node:path'
import { MODE, OUT } from './probeConfig.mjs'
import { costMode } from './costMode.mjs'
import { activityMode } from './activityMode.mjs'
import { fixtureMode } from './fixtureMode.mjs'
import { gridMode } from './gridMode.mjs'
import { frameMode } from './frameMode.mjs'
import { logoMode } from './logoMode.mjs'
import { shellMode } from './shellMode.mjs'

const modes = { cost: costMode, activity: activityMode, fixture: fixtureMode, grid: gridMode, frame: frameMode, logo: logoMode, shell: shellMode }
if (!modes[MODE]) throw new Error('Set MODE to one of ' + Object.keys(modes).join(', '))
const result = await modes[MODE]()
if (result.transformed === 0) throw new Error('idle-render: SurfaceCanvas was never transformed, so the idle mode did not reach the library')
writeFileSync(path.join(OUT, MODE + '.json'), JSON.stringify(result, null, 2))
console.log('wrote ' + path.join(OUT, MODE + '.json'))