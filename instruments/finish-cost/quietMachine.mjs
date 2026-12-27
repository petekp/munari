// Quiet machine — a watch over the programs outside this run that use enough CPU
// to disturb a GPU measurement beside them.
//
// The law: the machine is quiet while no other program averages more than
// BUSY_PERCENT of one core over a spell of SPELL_MS, and no virtual machine or
// Simulator is up. Those two count at any CPU use, because they can draw on the
// GPU while their CPU use stays low. Spotlight spreads its work over many small
// processes, so they count as one. kernel_task and WindowServer rise with the
// run's own drawing, so they never count.
//
// The spells follow each other without a gap, so a measurement is judged by the
// clock: it was disturbed when a busy spell overlaps it, whatever its numbers say.
// A look before and after a page load would miss what runs between them.
//
// Limits: it sees CPU use, not any other program's use of the GPU, and it misses
// what a process used in the spell in which it ended. It knows a virtual machine by
// the process of Apple's Virtualization framework, so not one that OrbStack
// runs. macOS only.

import { execFile } from 'node:child_process'
import path from 'node:path'
import { promisify } from 'node:util'

const BUSY_PERCENT = 30
const SPELL_MS = 5000
const RISES_WITH_THE_RUN = /^(kernel_task|WindowServer)$/
const GUESTS = new Map([['com.apple.Virtualization.VirtualMachine', 'a virtual machine'], ['launchd_sim', 'a Simulator']])
const SPOTLIGHT = /^(mds|mdworker|mdbulk|mdsync|corespotlight)/

const run = promisify(execFile)

/** CPU time as ps prints it, [[days-]hours:]minutes:seconds, in seconds. */
function secondsOf(text) {
  const [clock, days = '0'] = text.split('-').reverse()
  return clock.split(':').reduce((total, part) => total * 60 + Number(part), 0) + Number(days) * 86400
}

/** Each process in the output of `ps -Ao pid=,ppid=,time=,comm=`, by its id. */
export function parseProcesses(text) {
  return new Map(text.trim().split('\n').map((line) => {
    const [pid, parent, time, ...words] = line.trim().split(/\s+/)
    return [pid, { parent, seconds: secondsOf(time), name: path.basename(words.join(' ')) }]
  }))
}

/** What kept the machine from being quiet between two readings: guests, which have no percent, then the busiest program first. */
export function busyPrograms(before, after, elapsedMs, ownPid) {
  const isOwn = (pid) => {
    for (let at = pid; at; at = after.get(at)?.parent ?? before.get(at)?.parent) if (at === String(ownPid)) return true
    return false
  }
  const guests = [...new Map([...before, ...after])].filter(([, { name }]) => GUESTS.has(name)).map(([pid, { name }]) => ({ name: `${GUESTS.get(name)} (${pid})`, percent: null }))
  const totals = new Map()
  for (const [pid, { seconds, name }] of after) {
    if (RISES_WITH_THE_RUN.test(name) || GUESTS.has(name) || isOwn(pid)) continue
    const label = SPOTLIGHT.test(name) ? 'Spotlight' : `${name} (${pid})`
    const used = seconds - (before.get(pid)?.seconds ?? 0)
    totals.set(label, (totals.get(label) ?? 0) + 100 * used / (elapsedMs / 1000))
  }
  const programs = [...totals].filter(([, percent]) => percent > BUSY_PERCENT).sort((a, b) => b[1] - a[1]).map(([name, percent]) => ({ name, percent }))
  return [...guests, ...programs]
}

/** Busy programs in words, such as `node (412) 45 %`. */
export const inWords = (busy) => busy.map(({ name, percent }) => (percent === null ? name : `${name} ${percent.toFixed(0)} %`)).join(', ')

/** The programs of every busy spell that overlaps the time from `start` to `end`, each at its busiest. */
export function busyDuring(spells, start, end) {
  const most = new Map()
  for (const { name, percent } of spells.filter((spell) => spell.start < end && spell.end > start).flatMap((spell) => spell.busy)) {
    most.set(name, percent === null ? null : Math.max(percent, most.get(name) ?? 0))
  }
  return [...most].map(([name, percent]) => ({ name, percent }))
}

const readProcesses = async () => {
  const { stdout } = await run('/bin/ps', ['-Ao', 'pid=,ppid=,time=,comm='], { maxBuffer: 1 << 24 })
  return { at: performance.now(), processes: parseProcesses(stdout) }
}

/** Watches the machine until `stop`. `nextSpell` resolves when the present spell ends. */
export async function watchMachine() {
  const spells = []
  let last = await readProcesses()
  let isStopped = false
  let timer
  const spellAfter = () => new Promise((resolve, reject) => {
    timer = setTimeout(async () => {
      try {
        const now = await readProcesses()
        const spell = { start: last.at, end: now.at, busy: busyPrograms(last.processes, now.processes, now.at - last.at, process.pid) }
        spells.push(spell)
        last = now
        // fixed-wait: a spell is a set length of time, over which CPU use is averaged
        if (!isStopped) present = spellAfter()
        resolve(spell)
      } catch (error) {
        reject(error)
      }
    }, SPELL_MS)
  })
  // fixed-wait: a spell is a set length of time, over which CPU use is averaged
  let present = spellAfter()
  return {
    nextSpell: () => present,
    busyDuring: (start, end) => busyDuring(spells, start, end),
    stop() {
      isStopped = true
      clearTimeout(timer)
    },
  }
}
