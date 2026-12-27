import { describe, expect, it } from 'vitest'
import { busyDuring, busyPrograms, inWords, parseProcesses } from './quietMachine.mjs'

const before = parseProcesses(`
    0     0  90:00.00 kernel_task
  100     1   1:00.00 /Applications/OrbStack.app/Contents/MacOS/OrbStack Helper
  200     1   0:10.00 /usr/local/bin/node
  201   200   0:05.00 /Applications/Some App.app/Contents/MacOS/Some App
  301     1   0:01.00 /System/Library/mds_stores
  302     1   0:01.00 /System/Library/mdworker_shared
  400     1 1-02:00:00.00 /usr/libexec/steady
`)

const after = parseProcesses(`
    0     0  90:04.00 kernel_task
  100     1   1:10.00 /Applications/OrbStack.app/Contents/MacOS/OrbStack Helper
  200     1   0:14.00 /usr/local/bin/node
  201   200   0:09.00 /Applications/Some App.app/Contents/MacOS/Some App
  202   201   0:04.00 /Applications/Some App.app/Contents/MacOS/Some App Helper
  301     1   0:02.00 /System/Library/mds_stores
  302     1   0:02.00 /System/Library/mdworker_shared
  400     1 1-02:00:01.00 /usr/libexec/steady
  500     1   0:02.00 /usr/bin/clang
`)

describe('busyPrograms', () => {
  it('names the busy programs outside the run, the busiest first', () => {
    expect(inWords(busyPrograms(before, after, 5000, 200))).toBe('OrbStack Helper (100) 200 %, Spotlight 40 %, clang (500) 40 %')
  })

  it('counts the same work over a longer time as a quiet machine', () => {
    expect(busyPrograms(before, after, 50_000, 200)).toEqual([])
  })
})

describe('a virtual machine or a Simulator', () => {
  const guests = parseProcesses(`
  600     1   2:17.78 /System/Library/Frameworks/Virtualization.framework/Versions/A/XPCServices/com.apple.Virtualization.VirtualMachine.xpc/Contents/MacOS/com.apple.Virtualization.VirtualMachine
  601     1   0:00.10 /Library/Developer/PrivateFrameworks/CoreSimulator.framework/Resources/bin/launchd_sim
`)
  const words = 'a virtual machine (600), a Simulator (601)'

  it.each([
    ['idle through the whole spell', guests, guests],
    ['that stopped during the spell', guests, new Map()],
    ['that started during the spell', new Map(), guests],
  ])('%s is named', (_, first, second) => {
    expect(inWords(busyPrograms(first, second, 5000, 200))).toBe(words)
  })

  it('stays named over a whole measurement', () => {
    const busy = busyPrograms(guests, guests, 5000, 200)
    expect(inWords(busyDuring([{ start: 0, end: 5, busy }, { start: 5, end: 10, busy }], 2, 8))).toBe(words)
  })
})

describe('busyDuring', () => {
  const spells = [
    { start: 0, end: 5, busy: [{ name: 'node', percent: 90 }] },
    { start: 5, end: 10, busy: [] },
    { start: 10, end: 15, busy: [{ name: 'node', percent: 50 }, { name: 'clang', percent: 40 }] },
  ]

  it.each([
    [5, 10, ''],
    [4, 10, 'node 90 %'],
    [6, 11, 'node 50 %, clang 40 %'],
    [1, 14, 'node 90 %, clang 40 %'],
  ])('from %i to %i finds the busy spells that overlap', (start, end, words) => {
    expect(inWords(busyDuring(spells, start, end))).toBe(words)
  })
})
