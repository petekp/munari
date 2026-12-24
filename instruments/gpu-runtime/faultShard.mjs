// gate:gpu fault shard — runs gate:gpu under each deliberate fault of one
// shard of the faults `gpuRuntimeFaults.mjs` declares, and passes only when
// every one of those runs caught its fault.
//
// The law: every declared fault runs in exactly one shard, and a fault added
// later lands in a shard without a CI edit. Faults are dealt out longest
// first, by their time in FAULT_SECONDS, each to the shard with the least time
// so far; one with no recorded time counts as the average. Position in the
// declaration does not spread time: behind-kept alone takes 5.5 minutes, and
// the median of the others is under half a minute (CI, 2026-12-23).
//
// The fault: until 2026-12-16 no CI job ran gate:gpu under its faults, and
// on main detach-keeps-hold had stopped failing its cases unnoticed: all 12
// passed (m2, 2026-12-16). Removal also releases the page hold when the
// ElementSurface copy's cleanup syncs the hold, and the fault left that in
// place.
//
// Usage: npm run gate:gpu-faults -- <k>/<n>   (no argument runs every fault)
//
// Ownership: each fault, its named cases and its declared failure live in
// gpuRuntimeFaults.mjs; run.mjs judges one fault per run; ci/attempts.mjs
// runs each fault once and records it; gates-and-faults.yml names only
// the shards.

import path from 'node:path'
import { FAULT_ATTEMPTS, runAttempts } from '../ci/attempts.mjs'
import { faults } from './gpuRuntimeFaults.mjs'

// Each fault's run on a CI runner, in seconds: the median of 8 runs, 2026-12-23.
// Only the split between shards depends on these.
const FAULT_SECONDS = {
  'hold-undrawn': 113,
  'hold-reachable': 40,
  'restore-inexact': 21,
  'detach-keeps-hold': 54,
  'loss-keeps-hold': 93,
  'transition-shown': 7,
  'release-transition-shown': 7,
  'hold-transition-rebuilds': 19,
  'hold-opaque': 6,
  'focus-look-dropped': 10,
  'hold-build-mixed': 41,
  'hold-motion-running': 20,
  'hold-follow-ahead-only': 37,
  'hold-copies-renumbered': 22,
  'hold-motion-unfollowed': 18,
  'hold-follow-second-upload': 7,
  'hold-release-plays': 2,
  'copy-poses-running-only': 37,
  'idle-poll': 15,
  'resize-unfollowed': 17,
  'behind-unreported': 100,
  'behind-kept': 322,
  'behind-cleared-at-landing': 69,
  'behind-drops-copy': 31,
  'restored-writes-counted': 35,
  'hold-restarts-build': 42,
  'follower-control-state-unread': 27,
  'follower-control-state-stale': 30,
  'build-control-state-unread': 6,
  'element-kept': 6,
  'unregister-undrawn': 15,
  'capture-behind-cleared-at-landing': 58,
  'capture-behind-unwired': 50,
  'first-copy-rebuilt': 113,
  'ready-rebuilds-copy': 8,
  'loss-rebuilds-copy': 9,
  'loss-drops-copy': 9,
  'ready-skips-retry': 25,
  'ready-publishes-turned-down': 5,
  'ready-publishes-retry': 8,
  'admit-forgets-refusal': 11,
  'follower-forgets-turn-down': 13,
  'measurement-asks-admit': 38,
  'copy-skips-placement': 10,
  'held-copy-unreachable': 34,
  'released-copy-reachable': 7,
  'copy-controls-reachable': 29,
  'copy-region-inert': 25,
  'copy-editable': 5,
  'copy-editable-style': 5,
  'rebuilt-copy-held': 10,
  'host-leave-unreturned': 9,
  'sampler-leave-unreturned': 16,
  'sampler-cull-dropped': 4,
  'draw-mode-unreturned': 5,
  'draw-mode-warmup-skipped': 3,
  'draw-mode-after-paint': 4,
  'landing-redraws': 7,
  'draw-off-keeps-material': 3,
  'behind-only-on-restart': 35,
}

const shardArg = process.argv[2] ?? '1/1'
const match = /^(\d+)\/(\d+)$/.exec(shardArg)
const shard = match ? Number(match[1]) : 0
const shards = match ? Number(match[2]) : 0
if (!match || shards < 1 || shard < 1 || shard > shards) throw new Error(`the shard must be k/n with 1 <= k <= n, not ${shardArg}`)

const declared = Object.keys(faults)
const timed = declared.filter((name) => Object.hasOwn(FAULT_SECONDS, name))
const average = timed.length ? timed.reduce((sum, name) => sum + FAULT_SECONDS[name], 0) / timed.length : 1
const secondsOf = (name) => FAULT_SECONDS[name] ?? average
const load = Array.from({ length: shards }, () => 0)
const shardOf = new Map()
for (const name of declared.toSorted((a, b) => secondsOf(b) - secondsOf(a))) {
  const lightest = load.indexOf(Math.min(...load))
  load[lightest] += secondsOf(name)
  shardOf.set(name, lightest + 1)
}
const names = declared.filter((name) => shardOf.get(name) === shard)
const gate = path.join(import.meta.dirname, 'run.mjs')
const missed = []
const started = Date.now()
for (const name of names) {
  const runStarted = Date.now()
  console.log(`\n── gate:gpu under ${name} ─────`)
  const outcome = await runAttempts({ label: `gate:gpu under ${name}`, command: process.execPath, args: [gate], env: { GPU_RUNTIME_FAULT: name }, attempts: FAULT_ATTEMPTS })
  const seconds = Math.round((Date.now() - runStarted) / 1000)
  if (outcome === 'failed') missed.push(name)
  console.log(`gate:gpu under ${name}: ${outcome === 'failed' ? 'NOT CAUGHT' : 'caught'} in ${seconds} s`)
}
console.log(`\ngate:gpu faults ${shardArg}: ${names.length - missed.length} of ${names.length} caught in ${Math.round((Date.now() - started) / 1000)} s`)
if (missed.length) {
  console.error(`not caught: ${missed.join(', ')}`)
  process.exitCode = 1
}
