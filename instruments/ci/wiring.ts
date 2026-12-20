// CI wiring — reads the workflow files as text and finds what is wired
// incompletely: a gate script or declared fault that no workflow runs and no
// local-only entry explains, a job its workflow's required job does not wait
// on, a required job whose verdict can be ignored, a job with no time limit,
// a shard set with a gap, a gate step that runs without the retry record, and
// a fault check that retries. Only the commands of `run:` steps count as running something: a comment or
// a step name that mentions a gate runs nothing.
//
// The law: the YAML stays hand-written, and this check proves it complete.
// Every job of a workflow is in the `needs` of that workflow's required job
// (the one job branch protection requires), which runs with `if: always()`.
// Every `gate:*`/`probe:*` step goes through instruments/ci/attempts.mjs,
// except gate:gpu-faults, whose shard runner records each fault's run. A
// fault check runs once: a fault step passes `--once`, and a fault shard
// runner passes `attempts: FAULT_ATTEMPTS` (Pete, 2026-12-20: "No retry for
// fault checks").
//
// The fault: on 2026-12-19 each gate was wired by hand, and nothing checked
// the wiring. 15 gate scripts ran in no workflow without a stated reason,
// lift-cover ran 44 of its 46 declared faults, plume.yml was not a required
// check, and the required checks were 19 job names listed by hand, so a
// renamed or added job dropped out of what main required (CI wiring report,
// 2026-12-19).
//
// Ownership: the workflows own what runs where; localOnly.ts owns why the
// rest does not run; each gate's faults module owns its faults. This module
// only reads them; the YAML parsing covers the shapes these workflows use,
// two-space indentation included.

/** The name of the job in each workflow that waits on every other job. */
export const REQUIRED_JOB = 'required'

/** Gate steps whose runner records each run inside it. */
const RUNNERS_THAT_RECORD = ['gate:gpu-faults']

/** What marks a step as a fault check: it runs `gate:fault`, its name says it detects a fault, or it runs each case of a fault group. */
const FAULT_STEP = [/gate:fault --/, /^ {6}(?:- +)?name: .*\bdetects\b/m, /\$FAULTS\b/]

/** The step of the required job that judges the run. */
const VERDICT_COMMAND = 'instruments/ci/requiredJobs.mjs'

/** Each command line of every `run:` step, inline or in a block, without shell comment lines. */
export function runCommands(workflow: string): string[] {
  const lines = workflow.split('\n')
  const commands: string[] = []
  for (let index = 0; index < lines.length; index++) {
    const match = lines[index]?.match(/^( *)(?:- +)?run: *(.*)$/)
    if (!match) continue
    const indent = (match[1] ?? '').length
    const value = (match[2] ?? '').trim()
    if (!/^[|>][-+]?$/.test(value)) {
      if (value && !value.startsWith('#')) commands.push(value)
      continue
    }
    for (; index + 1 < lines.length; index++) {
      const next = lines[index + 1] ?? ''
      if (next.trim() !== '' && next.search(/\S/) <= indent) break
      const command = next.trim()
      if (command && !command.startsWith('#')) commands.push(command)
    }
  }
  return commands
}

/** Each step of a job, as the text from its `- ` line to the next step's. */
function jobSteps(body: string): string[] {
  return body.split(/^(?= {6}- )/m).filter((step) => step.startsWith('      - '))
}

/** Each top-level job of a workflow, by id, with the indented text under it. */
export function workflowJobs(workflow: string): Map<string, string> {
  const jobs = new Map<string, string>()
  const section = workflow.split(/^jobs:\n/m)[1] ?? ''
  for (const match of section.matchAll(/^ {2}([A-Za-z0-9_-]+):\n((?:(?: {4,}.*| *#.*)?\n)*)/gm)) {
    jobs.set(match[1] ?? '', match[2] ?? '')
  }
  return jobs
}

/** The job ids in a job's `needs`, in flow (`[a, b]`), block or scalar form. */
export function jobNeeds(body: string): string[] {
  const flow = body.match(/^ {4}needs: *\[([^\]]*)\]/m)
  if (flow) return (flow[1] ?? '').split(',').map((id) => id.trim()).filter(Boolean)
  const block = body.match(/^ {4}needs: *\n((?: {6,}- *\S+ *\n)+)/m)
  if (block) return [...(block[1] ?? '').matchAll(/- *(\S+)/g)].map((match) => match[1] ?? '')
  const scalar = body.match(/^ {4}needs: *(\S+) *$/m)
  return scalar ? [scalar[1] ?? ''] : []
}

/** Problems with a workflow's required job: missing, not run always, or not waiting on a job. */
export function requiredJobProblems(workflow: string): string[] {
  const jobs = workflowJobs(workflow)
  const required = jobs.get(REQUIRED_JOB)
  if (required === undefined) return [`no job named ${REQUIRED_JOB}`]
  const problems: string[] = []
  if (!/^ {4}if: *\$\{\{ *always\(\) *\}\} *$/m.test(required)) problems.push(`${REQUIRED_JOB} does not run with if: \${{ always() }}`)
  const needs = new Set(jobNeeds(required))
  for (const id of jobs.keys()) if (id !== REQUIRED_JOB && !needs.has(id)) problems.push(`${REQUIRED_JOB} does not wait on ${id}`)
  for (const id of needs) if (!jobs.has(id)) problems.push(`${REQUIRED_JOB} waits on ${id}, which is no job`)
  if (/^ {4}continue-on-error:/m.test(required)) problems.push(`${REQUIRED_JOB} sets continue-on-error`)
  const verdict = jobSteps(required).find((step) => runCommands(step).some((command) => command.includes(VERDICT_COMMAND)))
  if (verdict === undefined) problems.push(`${REQUIRED_JOB} has no step that runs ${VERDICT_COMMAND}`)
  else if (/^ +continue-on-error:/m.test(verdict)) problems.push(`${REQUIRED_JOB}'s verdict step sets continue-on-error`)
  return problems
}

/** Jobs with no `timeout-minutes` of their own. */
export function untimedJobs(workflow: string): string[] {
  return [...workflowJobs(workflow)].filter(([, body]) => !/^ {4}timeout-minutes: *\d+ *$/m.test(body)).map(([id]) => id)
}

/** Every `gate:*` script a workflow runs with `npm run`. */
export function gateScriptsRun(workflows: readonly string[]): Set<string> {
  const run = new Set<string>()
  for (const command of workflows.flatMap(runCommands)) for (const match of command.matchAll(/npm run (gate:[a-z0-9:-]+)/g)) run.add(match[1] ?? '')
  return run
}

/** Every fault a workflow runs with `gate:fault -- <gate> <fault>`, as `<gate> <fault>`. */
export function faultsRun(workflows: readonly string[]): Set<string> {
  const run = new Set<string>()
  for (const command of workflows.flatMap(runCommands)) for (const match of command.matchAll(/gate:fault -- ([a-z0-9-]+) ([a-z0-9-]+)/g)) run.add(`${match[1]} ${match[2]}`)
  return run
}

/** Gate scripts that no workflow runs and the local-only list does not name, and local-only entries that are stale. */
export function gateWiringProblems(scripts: readonly string[], workflows: readonly string[], localOnly: Readonly<Record<string, string>>): string[] {
  const run = gateScriptsRun(workflows)
  const gates = scripts.filter((name) => name.startsWith('gate:'))
  const problems: string[] = []
  for (const gate of gates) if (!run.has(gate) && !Object.hasOwn(localOnly, gate)) problems.push(`${gate} is in no workflow and not local-only`)
  for (const [gate, reason] of Object.entries(localOnly)) {
    if (!gates.includes(gate)) problems.push(`local-only ${gate} is no gate script`)
    if (run.has(gate)) problems.push(`local-only ${gate} runs in a workflow`)
    if (reason.trim().length < 20) problems.push(`local-only ${gate} gives no reason`)
  }
  return problems
}

/** Declared faults that nothing schedules and the local-only list does not name, and stale local-only entries. */
export function faultWiringProblems(declared: readonly string[], scheduled: ReadonlySet<string>, localOnly: Readonly<Record<string, string>>): string[] {
  const problems: string[] = []
  for (const fault of declared) if (!scheduled.has(fault) && !Object.hasOwn(localOnly, fault)) problems.push(`fault ${fault} is never scheduled and not local-only`)
  for (const [fault, reason] of Object.entries(localOnly)) {
    if (!declared.includes(fault)) problems.push(`local-only fault ${fault} is not declared`)
    if (scheduled.has(fault)) problems.push(`local-only fault ${fault} is scheduled`)
    if (reason.trim().length < 20) problems.push(`local-only fault ${fault} gives no reason`)
  }
  return problems
}

/**
 * Problems with a sharded runner's schedule in one job: the matrix values
 * `key` takes must be exactly 1/n … n/n, and some step must pass
 * `${{ matrix.<key> }}` to `command`.
 */
export function shardProblems(workflow: string, job: string, key: string, command: string): string[] {
  const body = workflowJobs(workflow).get(job)
  if (body === undefined) return [`no job ${job} runs ${command}`]
  const values = (body.match(new RegExp(`^ +${key}: *\\[([^\\]]*)\\]`, 'm'))?.[1] ?? '').split(',').map((value) => value.trim()).filter(Boolean)
  const counts = new Set(values.map((value) => value.split('/')[1]))
  const total = Number(values[0]?.split('/')[1])
  const expected = Array.from({ length: total > 0 ? total : 0 }, (_, index) => `${index + 1}/${total}`)
  const problems: string[] = []
  if (counts.size !== 1 || values.length !== expected.length || expected.some((shard) => !values.includes(shard))) {
    problems.push(`${job}'s ${key} values [${values.join(', ')}] are not every shard 1/n to n/n`)
  }
  if (!runCommands(body).some((line) => line.includes(`${command} \${{ matrix.${key} }}`))) problems.push(`no step of ${job} runs ${command} \${{ matrix.${key} }}`)
  return problems
}

/** Commands that run a `gate:*` or `probe:*` script without instruments/ci/attempts.mjs. */
export function unrecordedGateSteps(workflow: string): string[] {
  return runCommands(workflow)
    .filter((command) => /npm run (gate|probe):/.test(command))
    .filter((command) => !command.includes('instruments/ci/attempts.mjs') && !RUNNERS_THAT_RECORD.some((runner) => command.includes(`npm run ${runner}`)))
}

/** Commands of fault steps that run instruments/ci/attempts.mjs without `--once`. */
export function retriedFaultSteps(workflow: string): string[] {
  return [...workflowJobs(workflow).values()]
    .flatMap(jobSteps)
    .filter((step) => FAULT_STEP.some((marker) => marker.test(step)))
    .flatMap(runCommands)
    .filter((command) => command.includes('instruments/ci/attempts.mjs') && !attemptsOptions(command).includes('--once'))
}

/** The words between attempts.mjs and the `--` that starts its command. */
function attemptsOptions(command: string): string[] {
  return (command.split('instruments/ci/attempts.mjs')[1] ?? '').split(' -- ')[0]?.trim().split(/\s+/) ?? []
}

/** `runAttempts` calls in a fault shard runner's source that do not pass `attempts: FAULT_ATTEMPTS`. */
export function retriedFaultRuns(source: string): string[] {
  return [...source.matchAll(/runAttempts\(\{.*\}\)/g)].map((match) => match[0]).filter((call) => !/\battempts: FAULT_ATTEMPTS\b/.test(call))
}
