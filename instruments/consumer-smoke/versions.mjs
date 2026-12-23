// Consumer versions — which release of each package a consumer install gets:
// the lockfile's, or with CONSUMER_SMOKE_VERSIONS=newest the newest one.
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'

// A consumer install starts from a copy of the repo's lockfile, so npm keeps
// each version it holds that the declared ranges accept. A release published
// since, or one the registry lists and cannot yet serve, then cannot reach
// those packages.
const repoRoot = path.resolve(import.meta.dirname, '..', '..')
const lockPackages = JSON.parse(readFileSync(path.join(repoRoot, 'package-lock.json'), 'utf8')).packages
const seedPackages = Object.fromEntries(Object.entries(lockPackages).filter(([key, entry]) => key.startsWith('node_modules/') && !entry.link))

// CONSUMER_SMOKE_VERSIONS=newest installs as a new user would: no lockfile
// seed, and each package at the newest version its range accepts. The daily
// newest-dependencies run sets it.
export const VERSIONS = process.env.CONSUMER_SMOKE_VERSIONS ?? 'locked'
assert.ok(['locked', 'newest'].includes(VERSIONS), `CONSUMER_SMOKE_VERSIONS=${VERSIONS} is not locked or newest`)
const newest = VERSIONS === 'newest'
const declared = JSON.parse(readFileSync(path.join(repoRoot, 'packages/react/package.json'), 'utf8')).peerDependencies

// An install spec at the version the lockfile holds at its root, or with
// `newest`, at the declared range, else the lockfile's major.
export function locked(name) {
  const version = lockPackages[`node_modules/${name}`]?.version
  assert.ok(version, `package-lock.json holds no root version of ${name}`)
  if (!newest) return `${name}@${version}`
  return `${name}@${declared[name] ?? `^${version}`}`
}

// Named exactly here: the lockfile holds no version of @webgpu/types, and newer
// majors of the rest than the gate checks. TypeScript 7's own WebGPU types
// collide with @webgpu/types.
const consumerVersions = { '@webgpu/types': '0.1.74', typescript: '5.9.3', vite: '7.3.8', '@vitejs/plugin-react': '4.7.0' }
export const pinned = (name) => `${name}@${consumerVersions[name]}`

export function writeConsumerManifest(dir, name) {
  writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name, private: true, type: 'module' }, null, 2))
}

// npm 10 installs a locked package that only satisfies an optional peer, and
// npm 11 prunes it. So the seed leaves out Munari's optional peers, and every
// other optional peer no locked package depends on, unless the install names it.
const requiredByLock = new Set(Object.values(seedPackages).flatMap((entry) => Object.keys(entry.dependencies ?? {})))
const optionalPeers = new Set([
  ...Object.keys(lockPackages['packages/react'].peerDependenciesMeta),
  ...Object.values(lockPackages)
    .flatMap((entry) => Object.entries(entry.peerDependenciesMeta ?? {}))
    .filter(([peer, meta]) => meta.optional && !requiredByLock.has(peer))
    .map(([peer]) => peer),
])

// Not for a nested or pnpm install, whose layout is what the stage checks.
export function seedLockfile(dir, name, specs) {
  const unnamed = (key) => {
    const dependency = key.split('node_modules/').pop()
    return optionalPeers.has(dependency) && !specs.some((spec) => spec.startsWith(`${dependency}@`))
  }
  const seeded = Object.fromEntries(Object.entries(seedPackages).filter(([key]) => !unnamed(key)))
  const lockfile = { name, lockfileVersion: 3, requires: true, packages: { '': { name }, ...seeded } }
  writeFileSync(path.join(dir, 'package-lock.json'), JSON.stringify(lockfile))
}
