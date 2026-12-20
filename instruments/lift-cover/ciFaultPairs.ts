// lift-cover CI fault pairs — which lift-cover faults CI runs without the fault they
// extend.
//
// A fault named `<another fault>-<suffix>`, such as `offscreen-glass-unseen`, is that
// fault with one guard removed. Its step shows that the probe detects the missing
// guard only when the base fault, run on its own, passes. Otherwise a red step cannot
// tell a detected fault from a fixture that no longer survives the base fault. So CI
// runs each such base fault as well, in either lift-cover job.
//
// Until 2026-12-14 the lift-cover job ran `late-video-glass-unseen` and never
// `late-video-glass`, so a red step there could not name which of the two failed.

import { workflowJobs } from '../ci/wiring.ts'

/** The FAULT values that checks-and-capture.yml's lift-cover and lift-cover-cases jobs pass to probe:lift-cover. */
export function liftCoverFaultsInWorkflow(workflow: string): string[] {
  const ran: string[] = []
  const jobs = workflowJobs(workflow)
  for (const job of ['lift-cover', 'lift-cover-cases']) {
    const body = jobs.get(job) ?? ''
    for (const [, name = ''] of body.matchAll(/^\s+FAULT: (\S+)$/gm)) ran.push(name)
    for (const [, list = ''] of body.matchAll(/^\s+faults: (.+)$/gm)) {
      for (const entry of list.trim().split(/\s+/)) ran.push(entry.replace(/@.*$/, ''))
    }
  }
  return ran
}

/** Each fault in `ran` whose base fault, the longest name in `known` it extends, is not in `ran`. */
export function faultsWithoutTheirBase(ran: readonly string[], known: readonly string[]): string[] {
  const running = new Set(ran)
  return ran.filter((name) => {
    const base = known
      .filter((other) => name.startsWith(`${other}-`))
      .sort((a, b) => b.length - a.length)[0]
    return base !== undefined && !running.has(base)
  })
}
