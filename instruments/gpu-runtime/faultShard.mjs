// gate:gpu fault shard — runs gate:gpu under each deliberate fault of one
// shard of the faults `gpuRuntimeFaults.mjs` declares, and passes only when
// every one of those runs caught its fault.
//
// The law: shard k of n holds the faults at positions k-1, k-1+n, k-1+2n, …
// in declaration order, so the shards together run every declared fault once
// and a fault added later lands in a shard without a CI edit.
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
// runs a missed fault a second time and records both runs; gates-and-faults.yml names only
// the shards.

import path from 'node:path'
import { runAttempts } from '../ci/attempts.mjs'
import { faults } from './gpuRuntimeFaults.mjs'

const shardArg = process.argv[2] ?? '1/1'
const match = /^(\d+)\/(\d+)$/.exec(shardArg)
const shard = match ? Number(match[1]) : 0
const shards = match ? Number(match[2]) : 0
if (!match || shards < 1 || shard < 1 || shard > shards) throw new Error(`the shard must be k/n with 1 <= k <= n, not ${shardArg}`)

const names = Object.keys(faults).filter((_, index) => index % shards === shard - 1)
const gate = path.join(import.meta.dirname, 'run.mjs')
const missed = []
const started = Date.now()
for (const name of names) {
  const runStarted = Date.now()
  console.log(`\n── gate:gpu under ${name} ─────`)
  const outcome = await runAttempts({ label: `gate:gpu under ${name}`, command: process.execPath, args: [gate], env: { GPU_RUNTIME_FAULT: name } })
  const seconds = Math.round((Date.now() - runStarted) / 1000)
  if (outcome === 'failed') missed.push(name)
  console.log(`gate:gpu under ${name}: ${outcome === 'failed' ? 'NOT CAUGHT in either attempt' : outcome === 'passed' ? 'caught' : 'caught on the second attempt'} in ${seconds} s`)
}
console.log(`\ngate:gpu faults ${shardArg}: ${names.length - missed.length} of ${names.length} caught in ${Math.round((Date.now() - started) / 1000)} s`)
if (missed.length) {
  console.error(`not caught: ${missed.join(', ')}`)
  process.exitCode = 1
}
