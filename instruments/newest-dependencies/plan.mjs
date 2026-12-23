// The plan — which of Munari's dependencies have a newer release than
// package-lock.json holds, inside the ranges the published packages declare.
// It needs only Node and npm, so a day with nothing newer ends before any
// install. A version npm lists can answer 404 for a while after publishing;
// such a version is left for the next run.
import { execFileSync } from 'node:child_process'
import { appendFileSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const MANIFESTS = ['packages/react/package.json', 'packages/cli/package.json']

export function declaredRanges(manifests) {
  const ranges = {}
  for (const manifest of manifests) {
    for (const group of [manifest.dependencies, manifest.peerDependencies]) {
      for (const [name, range] of Object.entries(group ?? {})) if (!name.startsWith('@munari/')) ranges[name] = range
    }
  }
  return ranges
}

const numbers = (version) => version.split(/[.+-]/).slice(0, 3).map(Number)
export function isNewer(version, than) {
  const [a, b] = [numbers(version), numbers(than)]
  const differs = [0, 1, 2].find((i) => a[i] !== b[i])
  return differs !== undefined && a[differs] > b[differs]
}

export async function newerReleases({ ranges, locked, versionsIn, served }) {
  const releases = []
  for (const [name, range] of Object.entries(ranges)) {
    const from = locked(name)
    if (!from) continue
    const newer = versionsIn(name, range).filter((version) => isNewer(version, from))
    if (!newer.length) continue
    const to = newer.reduce((best, version) => (isNewer(version, best) ? version : best))
    if (await served(name, to)) releases.push({ name, from, to })
    else console.log(`${name}@${to} is listed but not served yet; left for the next run`)
  }
  return releases
}

const view = (spec, field) => JSON.parse(execFileSync('npm', ['view', spec, field, '--json'], { encoding: 'utf8' }) || '[]')

async function main() {
  const root = path.resolve(import.meta.dirname, '..', '..')
  const read = (file) => JSON.parse(readFileSync(path.join(root, file), 'utf8'))
  const lock = read('package-lock.json').packages
  const releases = await newerReleases({
    ranges: declaredRanges(MANIFESTS.map(read)),
    locked: (name) => lock[`node_modules/${name}`]?.version,
    versionsIn: (name, range) => [view(`${name}@${range}`, 'version')].flat(),
    served: async (name, version) => {
      const response = await fetch(view(`${name}@${version}`, 'dist.tarball'), { method: 'HEAD' })
      if (response.status === 404) return false
      if (!response.ok) throw new Error(`the registry answered ${response.status} for ${name}@${version}`)
      return true
    },
  })
  console.log(releases.length ? releases.map((r) => `${r.name} ${r.from} -> ${r.to}`).join('\n') : 'nothing newer than package-lock.json')
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `releases=${releases.length ? JSON.stringify(releases) : ''}\n`)
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main()
