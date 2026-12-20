// Payload base sizes — the entry sizes of the commit a change is judged against.
//
// The law: the base's sizes come from the artifact `payload-sizes-<sha>` that
// the payload-budget job saved when it measured that commit. When no saved
// sizes serve, because the base's run has not finished, is from before the
// job saved them or was measured on another Node major, the gate checks out
// the base in a temporary worktree, installs and builds it, and measures it.
// It never judges growth without a base: when neither source gives sizes, the
// gate fails.
//
// Saved sizes measured on another platform still serve. The same commit
// measured 0 to 30 B apart on Linux in CI and on macOS (c10776ce,
// 2026-12-20), far under the growth allowance, and the gate prints both
// platforms when they differ.
//
// Ownership: the payload-budget job in checks-and-capture.yml saves each
// run's sizes; this module finds a base's sizes; budget.ts judges them.

import { spawnSync, type SpawnSyncOptions } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseSavedSizes, savedSizesProblem, type Sizes } from './budget.ts'
import { measureEntries } from './measure.ts'

/** The artifact name the payload-budget job saves a commit's sizes under. */
const savedSizesName = (commit: string) => `payload-sizes-${commit}`
/** The file inside that artifact. */
const SAVED_SIZES_FILE = 'sizes.json'

function run(command: string, args: readonly string[], options: SpawnSyncOptions = {}) {
  const result = spawnSync(command, args, { encoding: 'utf8', ...options })
  const output = `${String(result.stderr ?? '')}${String(result.stdout ?? '')}`.trim()
  if (result.error) return { ok: false, stdout: '', problem: `${command} could not start: ${result.error.message}` }
  if (result.status !== 0) return { ok: false, stdout: '', problem: `${command} ${args.join(' ')} exited ${result.status}${output ? `: ${output.split('\n').slice(-3).join(' ')}` : ''}` }
  return { ok: true, stdout: String(result.stdout ?? ''), problem: '' }
}

/**
 * The environment for npm in another checkout, without NODE_ENV or npm's own
 * npm_* settings. Vite's build() sets NODE_ENV to production in the process
 * that calls it, and an `npm ci` that inherited it in a base worktree left
 * out the dev dependencies, tsdown among them: 126 of 238 packages (2026-12-20).
 */
export const npmEnvironment = () => Object.fromEntries(Object.entries(process.env).filter(([name]) => name !== 'NODE_ENV' && !name.toLowerCase().startsWith('npm_')))

/** The full sha of a revision in the repository, or null when it names no commit. */
export function commitOf(repo: string, revision: string): string | null {
  const result = run('git', ['rev-parse', '--verify', '--quiet', `${revision}^{commit}`], { cwd: repo })
  return result.ok ? result.stdout.trim() : null
}

/** The best common ancestor of two revisions, or null when they share none. */
export function mergeBase(repo: string, one: string, other: string): string | null {
  const result = run('git', ['merge-base', one, other], { cwd: repo })
  return result.ok ? result.stdout.trim() : null
}

/** The messages of the commits reachable from HEAD and not from the base. */
export function messagesSince(repo: string, base: string): string {
  const result = run('git', ['log', '--format=%B', `${base}..HEAD`], { cwd: repo })
  if (!result.ok) throw new Error(`payload: could not read the commits since ${base}: ${result.problem}`)
  return result.stdout
}

export type BaseSizes =
  | { readonly found: true; readonly sizes: Sizes; readonly source: 'saved' | 'built'; readonly description: string }
  | { readonly found: false; readonly problem: string }

interface ArtifactList {
  readonly artifacts?: readonly { readonly expired?: boolean; readonly workflow_run?: { readonly id?: number } }[]
}

function readArtifactList(text: string): ArtifactList | null {
  try {
    // SAFETY: the shape is GitHub's documented artifact list; each field read from it is optional and checked.
    return JSON.parse(text) as ArtifactList
  } catch {
    return null
  }
}

function readSavedSizes(file: string) {
  try {
    return parseSavedSizes(readFileSync(file, 'utf8'))
  } catch (error) {
    return { unreadable: error instanceof Error ? error.message : String(error) }
  }
}

/** The base's sizes as the payload-budget job saved them, through the GitHub CLI. */
function savedSizes(repo: string, commit: string, runningNode: string, runningPlatform: string): BaseSizes {
  const name = savedSizesName(commit)
  const listed = run('gh', ['api', `repos/{owner}/{repo}/actions/artifacts?name=${name}&per_page=20`], { cwd: repo })
  if (!listed.ok) return { found: false, problem: `could not list saved sizes: ${listed.problem}` }
  const list = readArtifactList(listed.stdout)
  if (list === null) return { found: false, problem: 'gh returned an artifact list that does not parse' }
  const runId = list.artifacts?.find((artifact) => artifact.expired === false && artifact.workflow_run?.id !== undefined)?.workflow_run?.id
  if (runId === undefined) return { found: false, problem: `no CI run saved ${name}` }
  const folder = mkdtempSync(join(tmpdir(), 'munari-payload-saved-'))
  try {
    const downloaded = run('gh', ['run', 'download', String(runId), '--name', name, '--dir', folder], { cwd: repo })
    if (!downloaded.ok) return { found: false, problem: `could not download ${name} from run ${runId}: ${downloaded.problem}` }
    const file = join(folder, SAVED_SIZES_FILE)
    if (!existsSync(file)) return { found: false, problem: `${name} from run ${runId} holds no ${SAVED_SIZES_FILE}` }
    const saved = readSavedSizes(file)
    if ('unreadable' in saved) return { found: false, problem: `${name} from run ${runId} does not parse: ${saved.unreadable}` }
    const problem = savedSizesProblem(saved, commit, runningNode)
    if (problem) return { found: false, problem: `${name} from run ${runId} does not serve: ${problem}` }
    const platform = saved.platform === runningPlatform ? '' : `, measured on ${saved.platform} and compared with this run on ${runningPlatform}`
    return { found: true, sizes: saved.sizes, source: 'saved', description: `saved by CI run ${runId} on Node ${saved.node}${platform}` }
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
}

/** The base's sizes measured from a temporary worktree of it, installed and built with its own lockfile. */
async function builtSizes(repo: string, commit: string): Promise<BaseSizes> {
  const folder = mkdtempSync(join(tmpdir(), 'munari-payload-base-'))
  const added = run('git', ['worktree', 'add', '--detach', folder, commit], { cwd: repo })
  if (!added.ok) {
    rmSync(folder, { recursive: true, force: true })
    return { found: false, problem: `could not check out the base: ${added.problem}` }
  }
  try {
    console.log(`payload: building the base ${commit.slice(0, 10)} in ${folder}`)
    for (const args of [['ci', '--no-audit', '--no-fund'], ['run', 'build', '-w', '@petepetrash/munari']]) {
      const step = run('npm', args, { cwd: folder, env: npmEnvironment(), stdio: ['ignore', 'inherit', 'inherit'] })
      if (!step.ok) return { found: false, problem: `could not build the base: ${step.problem}` }
    }
    return { found: true, sizes: await measureEntries(folder), source: 'built', description: 'built in this run' }
  } catch (error) {
    return { found: false, problem: `could not measure the base: ${error instanceof Error ? error.message : String(error)}` }
  } finally {
    run('git', ['worktree', 'remove', '--force', folder], { cwd: repo })
    rmSync(folder, { recursive: true, force: true })
  }
}

/** The sizes of the base commit: saved by CI when they serve, else built here unless `buildMissing` is false. */
export async function baseSizes(repo: string, commit: string, runningNode: string, runningPlatform: string, buildMissing: boolean): Promise<BaseSizes> {
  const saved = savedSizes(repo, commit, runningNode, runningPlatform)
  if (saved.found || !buildMissing) return saved
  console.log(`payload: no saved sizes serve for the base ${commit.slice(0, 10)} (${saved.problem}), so this run builds it`)
  const built = await builtSizes(repo, commit)
  if (built.found) return built
  return { found: false, problem: `${saved.problem}; ${built.problem}` }
}
