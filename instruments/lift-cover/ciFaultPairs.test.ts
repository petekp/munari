import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { faults } from './faults.mjs'
import { faultsWithoutTheirBase, liftCoverFaultsInWorkflow } from './ciFaultPairs.ts'

const workflow = `jobs:
  lift-cover:
    steps:
      - name: probe:lift-cover passes under the late-glass stress
        env:
          FAULT: late-glass
      - name: probe:lift-cover detects FAULT=offscreen-glass-unseen
        env:
          FAULT: offscreen-glass-unseen
  lift-cover-cases:
    strategy:
      matrix:
        include:
          - group: reveal
            faults: reveal-signal reveal-signal-unseen@1
  gpu-gates:
    steps:
      - env:
          FAULT: video-glass
`

const knownFaults = Object.keys(faults)

describe('lift-cover CI fault pairs', () => {
  it('reads the faults of both lift-cover jobs and no other job', () => {
    expect(liftCoverFaultsInWorkflow(workflow)).toEqual(['late-glass', 'offscreen-glass-unseen', 'reveal-signal', 'reveal-signal-unseen'])
  })

  it('names a fault whose base fault CI does not run', () => {
    expect(faultsWithoutTheirBase(liftCoverFaultsInWorkflow(workflow), knownFaults)).toEqual(['offscreen-glass-unseen'])
  })

  it('takes the longest fault name a fault extends as its base', () => {
    expect(faultsWithoutTheirBase(['video-glass', 'late-video-glass-unseen'], knownFaults)).toEqual(['late-video-glass-unseen'])
    expect(faultsWithoutTheirBase(['late-video-glass', 'late-video-glass-unseen'], knownFaults)).toEqual([])
  })

  it('finds every fault the repository workflow runs, each with its base fault', () => {
    const real = readFileSync(join(import.meta.dirname, '../../.github/workflows/checks-and-capture.yml'), 'utf8')
    const ran = liftCoverFaultsInWorkflow(real)
    expect(ran.filter((name) => !knownFaults.includes(name))).toEqual([])
    expect(ran.length).toBeGreaterThan(30)
    expect(faultsWithoutTheirBase(ran, knownFaults)).toEqual([])
  })
})
