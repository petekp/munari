// Tweak panel fault shard — runs gate:lab-interactions under each tweak panel
// fault of one shard, through faultRun.mjs, and passes only when every one of
// those runs caught its fault.
//
// The law: shard k of n holds the faults at positions k-1, k-1+n, k-1+2n, …
// in tweakPanelPatches.mjs's declaration order, so the shards together run
// every tweak panel fault once and a fault added later lands in a shard
// without a CI edit.
//
// The fault: until 2026-12-19 no CI job ran the tweak panel's faults, and on
// main panel-message-timed-from-press passed the gate in some runs: the press
// it was timed from came one frame before the message showed, so it cut the
// message short by under 10 ms (Plume, m2 Linux container, 2026-12-18).
//
// Usage: node instruments/lab-interactions/tweakPanelFaultShard.mjs <k>/<n>
// (no argument runs every fault)
//
// Ownership: each fault's patch lives in tweakPanelPatches.mjs, its named
// cases and declared failure in faults.mjs; faultRun.mjs judges one fault per
// run; ci/attempts.mjs runs a missed fault a second time and records both
// runs; gates-and-faults.yml names only the shards, and runs each after
// gate:gpu's shard of the same number on its gpu-faults runner, only when that
// shard passed.

import path from 'node:path'
import { runAttempts } from '../ci/attempts.mjs'
import { tweakPanelFaults } from './tweakPanelPatches.mjs'

// The limit CI sets on each attempt of every other lab-interactions fault
// step. This step sets none of its own.
const FAULT_RUN_LIMIT_MS = 10 * 60_000

const shardArg = process.argv[2] ?? '1/1'
const match = /^(\d+)\/(\d+)$/.exec(shardArg)
const shard = match ? Number(match[1]) : 0
const shards = match ? Number(match[2]) : 0
if (!match || shards < 1 || shard < 1 || shard > shards) throw new Error(`the shard must be k/n with 1 <= k <= n, not ${shardArg}`)

const names = Object.keys(tweakPanelFaults).filter((_, index) => index % shards === shard - 1)
const faultRun = path.resolve(import.meta.dirname, '..', 'faultRun.mjs')
const missed = []
const started = Date.now()
for (const name of names) {
  const runStarted = Date.now()
  console.log(`\n── gate:lab-interactions under ${name} ─────`)
  const outcome = await runAttempts({ label: `gate:lab-interactions under ${name}`, command: process.execPath, args: [faultRun, 'lab-interactions', name], limitMs: FAULT_RUN_LIMIT_MS })
  const seconds = Math.round((Date.now() - runStarted) / 1000)
  if (outcome === 'failed') missed.push(name)
  console.log(`gate:lab-interactions under ${name}: ${outcome === 'failed' ? 'NOT CAUGHT in either attempt' : outcome === 'passed' ? 'caught' : 'caught on the second attempt'} in ${seconds} s`)
}
console.log(`\ntweak panel faults ${shardArg}: ${names.length - missed.length} of ${names.length} caught in ${Math.round((Date.now() - started) / 1000)} s`)
if (missed.length) {
  console.error(`not caught: ${missed.join(', ')}`)
  process.exitCode = 1
}
