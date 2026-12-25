import { describe, expect, it } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { faultGates } from '../faultGates.mjs'
import { faults as liftCoverFaults } from '../lift-cover/faults.mjs'
import { liftCoverFaultsInWorkflow } from '../lift-cover/ciFaultPairs.ts'
import { tweakPanelFaults } from '../lab-interactions/tweakPanelPatches.mjs'
import { checksWithNoPlantedFault, localOnlyFaults, localOnlyFaultSettings, localOnlyGates } from './localOnly.ts'
import {
  checkLabel,
  checksRun,
  chromeJobsThatMaySkip,
  faultSettingProblems,
  faultSettingsRead,
  faultWiringProblems,
  faultsRun,
  gateScriptsRun,
  gateWiringProblems,
  jobNeeds,
  requiredJobProblems,
  retriedFaultRuns,
  retriedFaultSteps,
  runCommands,
  shardProblems,
  unrecordedGateSteps,
  untimedJobs,
  workflowJobs,
} from './wiring.ts'

const root = join(import.meta.dirname, '..', '..')
const workflowDir = join(root, '.github', 'workflows')
const ciWorkflows = new Map<string, string>(
  readdirSync(workflowDir)
    .filter((name) => name.endsWith('.yml'))
    .map((name) => [name, readFileSync(join(workflowDir, name), 'utf8')] as const)
    .filter(([, text]) => /^ {2}pull_request:/m.test(text)),
)
const workflowTexts = [...ciWorkflows.values()]
const gatesAndFaults = ciWorkflows.get('gates-and-faults.yml') ?? ''
const { scripts: packageScripts }: { scripts: Record<string, string> } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const scripts = Object.keys(packageScripts).filter((name) => name.startsWith('gate:'))
const faultRunners = ['gate:fault', 'gate:gpu-faults']

const workflow = `name: example
jobs:
  build:
    runs-on: ubuntu-latest
    timeout-minutes: 10
    steps:
      # npm run gate:commented
      - name: npm run gate:named
        run: npm run gate:alpha
      - run: |
          # npm run gate:shell-comment
          npm run gate:fault -- alpha broken
  shards:
    timeout-minutes: 10
    strategy:
      matrix:
        shard: [1/3, 2/3, 3/3]
    steps:
      - run: node runner.mjs \${{ matrix.shard }}
  required:
    needs: [build, shards]
    if: \${{ always() }}
    runs-on: ubuntu-latest
    timeout-minutes: 10
    steps:
      - name: Download
        continue-on-error: true
        run: echo download
      - name: Every job passed
        run: node instruments/ci/requiredJobs.mjs results
`

describe('reading a workflow', () => {
  it('finds each top-level job and its needs in flow, block and scalar form', () => {
    expect([...workflowJobs(workflow).keys()]).toEqual(['build', 'shards', 'required'])
    expect(jobNeeds('    needs: [a, b]\n')).toEqual(['a', 'b'])
    expect(jobNeeds('    needs:\n      - a\n      - b\n')).toEqual(['a', 'b'])
    expect(jobNeeds('    needs: a\n')).toEqual(['a'])
  })

  it('reads commands only from run steps, inline and in blocks, without comments or step names', () => {
    expect(runCommands(workflow)).toEqual(['npm run gate:alpha', 'npm run gate:fault -- alpha broken', 'node runner.mjs ${{ matrix.shard }}', 'echo download', 'node instruments/ci/requiredJobs.mjs results'])
    expect([...gateScriptsRun([workflow])]).toEqual(['gate:alpha', 'gate:fault'])
    expect([...faultsRun([workflow])]).toEqual(['alpha broken'])
  })
})

const aliased = `jobs:
  first:
    steps:
      - &chrome
        uses: ./.github/actions/pinned-chrome
      - run: echo first
  second:
    steps:
      - *chrome
`

describe('step aliases', () => {
  it('reads an aliased step as the step it anchors', () => {
    expect(workflowJobs(aliased).get('second')).toBe('    steps:\n      - uses: ./.github/actions/pinned-chrome\n')
    expect(chromeJobsThatMaySkip(aliased)).toEqual(['first', 'second'])
  })

  it('fails on an alias that no step anchors', () => {
    expect(() => workflowJobs(aliased.replace('&chrome', '&other'))).toThrow('step alias *chrome has no anchored step')
  })
})

describe('the checks a workflow runs', () => {
  const checks = `jobs:
  gates:
    env:
      STRICT_CAPABILITY: '1'
      DPRS: '1,2'
    strategy:
      matrix:
        engine: [chrome, snapdom]
        shard: [1/2, 2/2]
    steps:
      - uses: ./.github/actions/pinned-chrome
      - name: probe:alpha
        run: node instruments/ci/attempts.mjs --name "probe:alpha MODE=fast" -- npm run probe:alpha
        env:
          MODE: fast
      - run: node instruments/ci/attempts.mjs -- npm run gate:beta
        env:
          ENGINE: \${{ matrix.engine }}
          SHARD: \${{ matrix.shard }}
      - run: node instruments/ci/attempts.mjs --once -- npm run gate:fault -- beta broken
      - run: node instruments/ci/attempts.mjs --once -- npm run probe:alpha
        env:
          FAULT: late
`

  it('names each run with its arguments, its job and step settings, and every matrix value', () => {
    expect(checksRun(checks)).toEqual([
      'probe:alpha DPRS=1,2 MODE=fast',
      'gate:beta DPRS=1,2 ENGINE=chrome SHARD=1/2',
      'gate:beta DPRS=1,2 ENGINE=chrome SHARD=2/2',
      'gate:beta DPRS=1,2 ENGINE=snapdom SHARD=1/2',
      'gate:beta DPRS=1,2 ENGINE=snapdom SHARD=2/2',
      'gate:fault -- beta broken DPRS=1,2',
    ])
    expect(checkLabel('gate:beta SHARD=1/2 ENGINE=chrome DPRS=1,2')).toBe('gate:beta DPRS=1,2 ENGINE=chrome SHARD=1/2')
  })

  it('names a Chrome job whose checks may skip when a capability is missing', () => {
    expect(chromeJobsThatMaySkip(checks)).toEqual([])
    expect(chromeJobsThatMaySkip(checks.replace("      STRICT_CAPABILITY: '1'\n", ''))).toEqual(['gates'])
  })

  it("reads the setting from the workflow's env, with the job's value winning", () => {
    const shared = `env:\n  STRICT_CAPABILITY: '1'\n${checks.replace("      STRICT_CAPABILITY: '1'\n", '')}`
    expect(chromeJobsThatMaySkip(shared)).toEqual([])
    expect(chromeJobsThatMaySkip(shared.replace("      DPRS: '1,2'\n", "      STRICT_CAPABILITY: '0'\n"))).toEqual(['gates'])
  })
})

describe('the required job', () => {
  it('passes a workflow whose required job waits on every job and always runs', () => {
    expect(requiredJobProblems(workflow)).toEqual([])
  })

  it('names a job the required job does not wait on', () => {
    expect(requiredJobProblems(workflow.replace('needs: [build, shards]', 'needs: [build]'))).toEqual(['required does not wait on shards'])
  })

  it('names a required job that skips when a job it waits on fails', () => {
    expect(requiredJobProblems(workflow.replace('    if: ${{ always() }}\n', ''))).toEqual(['required does not run with if: ${{ always() }}'])
  })

  it('names a workflow with no required job', () => {
    expect(requiredJobProblems(workflow.replace('  required:', '  aggregate:'))).toEqual(['no job named required'])
  })

  it('names a required job whose verdict step or whole job continues on error', () => {
    expect(requiredJobProblems(workflow.replace('      - name: Every job passed\n', '      - name: Every job passed\n        continue-on-error: true\n'))).toEqual([
      "required's verdict step sets continue-on-error",
    ])
    expect(requiredJobProblems(workflow.replace('    if: ${{ always() }}\n', '    if: ${{ always() }}\n    continue-on-error: true\n'))).toEqual(['required sets continue-on-error'])
  })

  it('names a required job with no verdict step', () => {
    expect(requiredJobProblems(workflow.replace('node instruments/ci/requiredJobs.mjs results', 'echo passed'))).toEqual(['required has no step that runs instruments/ci/requiredJobs.mjs'])
  })
})

describe('job time limits', () => {
  it('names a job with no timeout-minutes', () => {
    expect(untimedJobs(workflow)).toEqual([])
    expect(untimedJobs(workflow.replace('  shards:\n    timeout-minutes: 10\n', '  shards:\n'))).toEqual(['shards'])
  })
})

describe('gate scripts', () => {
  it('names a gate script that no workflow runs and no local-only entry explains', () => {
    expect(gateWiringProblems(['gate:alpha', 'gate:beta'], [workflow], {})).toEqual(['gate:beta is in no workflow and not local-only'])
  })

  it('names a local-only entry that runs in a workflow, names no script, or gives no reason', () => {
    expect(gateWiringProblems(['gate:alpha', 'gate:beta'], [workflow], { 'gate:alpha': 'a reason long enough to read', 'gate:beta': 'later', 'gate:gone': 'a reason long enough to read' })).toEqual([
      'local-only gate:alpha runs in a workflow',
      'local-only gate:beta gives no reason',
      'local-only gate:gone is no gate script',
    ])
  })
})

describe('faults', () => {
  it('names a declared fault that nothing schedules and no local-only entry explains', () => {
    expect(faultWiringProblems(['g one', 'g two'], new Set(['g one']), {})).toEqual(['fault g two is never scheduled and not local-only'])
  })

  it('names a local-only fault that is scheduled or undeclared', () => {
    expect(faultWiringProblems(['g one'], new Set(['g one']), { 'g one': 'a reason long enough to read', 'g gone': 'a reason long enough to read' })).toEqual([
      'local-only fault g one is scheduled',
      'local-only fault g gone is not declared',
    ])
  })
})

describe('planted-fault settings', () => {
  const sources = new Map([
    ['checks/run.mjs', "import { fault } from './lib/fault.mjs'\nconst late = await import('../late.mjs')\nimport { join } from 'node:path'\n"],
    ['checks/lib/fault.mjs', "import '../run.mjs'\nexport const fault = process.env.ALPHA_FAULT || null\n"],
    ['late.mjs', 'const report = process.env.FAULT_REPORT\nconst fault = process.env.FAULT\n'],
  ])
  const sourceOf = (file: string) => sources.get(file) ?? ''
  const reason = 'a reason long enough to read'

  it('reads the settings of an entry and of everything it imports', () => {
    expect(faultSettingsRead('checks/run.mjs', sourceOf)).toEqual(['ALPHA_FAULT', 'FAULT'])
  })

  it('names a setting no declared fault sets and a check with no planted fault', () => {
    const checks = new Map([
      ['gate:alpha', { reads: ['ALPHA_FAULT', 'OTHER_FAULT'], declares: new Set(['ALPHA_FAULT']) }],
      ['gate:beta', { reads: ['BETA_FAULT'], declares: null }],
      ['gate:gamma', { reads: [], declares: new Set<string>() }],
      ['gate:delta', { reads: [], declares: null }],
    ])
    expect(faultSettingProblems(checks, {}, [])).toEqual([
      'no declared fault sets gate:alpha OTHER_FAULT: declare its faults in a module that faultGates.mjs lists, or give the reason in localOnlyFaultSettings',
      'no declared fault sets gate:beta BETA_FAULT: declare its faults in a module that faultGates.mjs lists, or give the reason in localOnlyFaultSettings',
      'gate:delta has no planted fault to prove it can fail: declare one in a module that faultGates.mjs lists',
    ])
    expect(faultSettingProblems(checks, { 'gate:alpha OTHER_FAULT': reason, 'gate:beta BETA_FAULT': reason }, ['gate:delta'])).toEqual([])
  })

  it('names a stale entry and one with no reason', () => {
    const checks = new Map([['gate:alpha', { reads: ['ALPHA_FAULT'], declares: new Set(['ALPHA_FAULT']) }]])
    expect(faultSettingProblems(checks, { 'gate:alpha ALPHA_FAULT': 'later' }, ['gate:alpha'])).toEqual([
      'localOnlyFaultSettings names gate:alpha ALPHA_FAULT, which a declared fault sets or no check reads',
      'localOnlyFaultSettings gives no reason for gate:alpha ALPHA_FAULT',
      'checksWithNoPlantedFault names gate:alpha, which has a planted fault or is no check',
    ])
  })
})

describe('shards', () => {
  it('passes a matrix that holds every shard and a step that passes it on', () => {
    expect(shardProblems(workflow, 'shards', 'shard', 'node runner.mjs')).toEqual([])
  })

  it('names a matrix that drops a shard', () => {
    expect(shardProblems(workflow.replace('[1/3, 2/3, 3/3]', '[1/3, 3/3]'), 'shards', 'shard', 'node runner.mjs')).toEqual(["shards's shard values [1/3, 3/3] are not every shard 1/n to n/n"])
  })

  it('names a job whose steps never pass the shard on', () => {
    expect(shardProblems(workflow.replace('node runner.mjs ${{ matrix.shard }}', 'node runner.mjs 1/3'), 'shards', 'shard', 'node runner.mjs')).toEqual([
      'no step of shards runs node runner.mjs ${{ matrix.shard }}',
    ])
  })
})

describe('gate steps', () => {
  it('names a gate step that runs without the attempt record', () => {
    const recorded = workflow.replace('npm run gate:fault', 'node instruments/ci/attempts.mjs -- npm run gate:fault')
    expect(unrecordedGateSteps(recorded)).toEqual(['npm run gate:alpha'])
    expect(unrecordedGateSteps(recorded.replace('run: npm run gate:alpha', 'run: node instruments/ci/attempts.mjs -- npm run gate:alpha'))).toEqual([])
  })
})

const faultSteps = `name: faults
jobs:
  checks:
    timeout-minutes: 10
    steps:
      - name: gate:alpha
        run: node instruments/ci/attempts.mjs -- npm run gate:alpha
      - name: gate:fault -- alpha broken
        run: node instruments/ci/attempts.mjs --minutes 10 -- npm run gate:fault -- alpha broken
      - name: probe:beta detects FAULT=late
        run: node instruments/ci/attempts.mjs --name "probe:beta FAULT=$FAULT" -- npm run probe:beta
        env:
          FAULT: late
      - name: probe:beta passes under the slow stress
        run: node instruments/ci/attempts.mjs --name "probe:beta FAULT=$FAULT" -- npm run probe:beta
        env:
          FAULT: slow
      - name: probe:beta under each case of the group
        run: |
          for fault in $FAULTS; do
            FAULT="$fault" node instruments/ci/attempts.mjs --name "probe:beta FAULT=$fault" -- npm run probe:beta
          done
`

describe('fault checks', () => {
  it('names each fault step that runs attempts.mjs without --once, and no gate or stress step', () => {
    expect(retriedFaultSteps(faultSteps)).toEqual([
      'node instruments/ci/attempts.mjs --minutes 10 -- npm run gate:fault -- alpha broken',
      'node instruments/ci/attempts.mjs --name "probe:beta FAULT=$FAULT" -- npm run probe:beta',
      'FAULT="$fault" node instruments/ci/attempts.mjs --name "probe:beta FAULT=$fault" -- npm run probe:beta',
    ])
    expect(retriedFaultSteps(faultSteps.replaceAll('attempts.mjs --', 'attempts.mjs --once --'))).toEqual([])
  })

  it('names a fault shard runner call that does not pass FAULT_ATTEMPTS', () => {
    const retried = "await runAttempts({ label: 'gate:gpu under x', command, args, env: { GPU_RUNTIME_FAULT: x }, attempts: GATE_ATTEMPTS })"
    expect(retriedFaultRuns(retried)).toEqual([retried.slice(6)])
    expect(retriedFaultRuns(retried.replace('GATE_ATTEMPTS', 'FAULT_ATTEMPTS'))).toEqual([])
  })
})

describe("this repo's CI wiring", () => {
  it('reads the four CI workflows', () => {
    expect([...ciWorkflows.keys()].sort()).toEqual(['checks-and-capture.yml', 'demo-controls.yml', 'gates-and-faults.yml', 'plume.yml'])
  })

  it.each([...ciWorkflows])('%s has a required job that waits on every job', (_, text) => {
    expect(requiredJobProblems(text)).toEqual([])
  })

  it.each([...ciWorkflows])('%s gives every job a timeout-minutes', (_, text) => {
    expect(untimedJobs(text)).toEqual([])
  })

  it('runs every gate script in a workflow or lists it as local-only with a reason', () => {
    expect(gateWiringProblems(scripts, workflowTexts, localOnlyGates)).toEqual([])
  })

  it('schedules every declared fault or lists it as local-only with a reason', async () => {
    const declared: string[] = []
    for (const [gate, load] of Object.entries(faultGates)) {
      const { faultGate } = await load()
      for (const fault of Object.keys(faultGate.faults)) declared.push(`${gate} ${fault}`)
    }
    for (const fault of Object.keys(liftCoverFaults)) declared.push(`lift-cover ${fault}`)
    const scheduled = new Set([
      ...faultsRun(workflowTexts),
      ...workflowTexts.flatMap((text) => liftCoverFaultsInWorkflow(text)).map((fault) => `lift-cover ${fault}`),
      ...Object.keys(tweakPanelFaults).map((fault) => `lab-interactions ${fault}`),
    ])
    expect(faultWiringProblems(declared, scheduled, localOnlyFaults)).toEqual([])
  })

  it('sets every planted-fault setting a check reads from a declared fault, and plants one in every check', async () => {
    const declaredIn = new Map([
      ['instruments/gpu-runtime', new Set(['GPU_RUNTIME_FAULT'])],
      ['instruments/lift-cover', new Set(['FAULT'])],
    ])
    for (const load of Object.values(faultGates)) {
      const { faultGate } = await load()
      const folder = dirname(faultGate.script)
      const settings = declaredIn.get(folder) ?? new Set<string>()
      for (const fault of Object.values(faultGate.faults)) for (const setting of Object.keys(fault.env ?? {})) settings.add(setting)
      declaredIn.set(folder, settings)
    }
    const probesRun = new Set(workflowTexts.flatMap((text) => runCommands(text)).flatMap((command) => command.match(/(?<=npm run )probe:[\w-]+/g) ?? []))
    const checks = new Map(
      Object.entries(packageScripts)
        .filter(([name]) => (name.startsWith('gate:') && !faultRunners.includes(name)) || probesRun.has(name))
        .map(([name, command]) => {
          const entries = [...command.matchAll(/instruments\/[\w./-]+\.mjs/g)].map(([entry]) => entry)
          expect(entries, `${name} runs no file under instruments/`).not.toEqual([])
          const reads = entries.flatMap((entry) => faultSettingsRead(entry, (file) => readFileSync(join(root, file), 'utf8')))
          return [name, { reads: [...new Set(reads)], declares: declaredIn.get(dirname(entries[0] ?? '')) ?? null }] as const
        }),
    )
    expect(faultSettingProblems(checks, localOnlyFaultSettings, checksWithNoPlantedFault)).toEqual([])
  })

  it('runs every shard of the gate:gpu faults and the tweak panel faults', () => {
    expect([...shardProblems(gatesAndFaults, 'gpu-faults', 'shard', 'npm run gate:gpu-faults --'), ...shardProblems(gatesAndFaults, 'gpu-faults', 'shard', 'node instruments/lab-interactions/tweakPanelFaultShard.mjs')]).toEqual([])
  })

  it.each([...ciWorkflows])('%s records the attempts of every gate step', (_, text) => {
    expect(unrecordedGateSteps(text)).toEqual([])
  })

  it.each([...ciWorkflows])('%s fails instead of skipping when Chrome lacks a capability', (_, text) => {
    expect(chromeJobsThatMaySkip(text)).toEqual([])
  })

  it.each([...ciWorkflows])('%s runs every fault check once', (_, text) => {
    expect(retriedFaultSteps(text)).toEqual([])
  })

  it.each(['instruments/gpu-runtime/faultShard.mjs', 'instruments/lab-interactions/tweakPanelFaultShard.mjs'])('%s runs each fault once', (file) => {
    const source = readFileSync(join(root, file), 'utf8')
    expect(source).toContain('runAttempts(')
    expect(retriedFaultRuns(source)).toEqual([])
  })
})
