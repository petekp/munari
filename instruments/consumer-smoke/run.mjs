// Clean-room external consumer smoke gate across packed npm tarballs.
//
// Packs `packages/react/dist` and `packages/cli/dist`, installs them into fresh
// external directories without symlinks or source aliases, runs the CLI workflow
// (`init`, `list`, `info`, `add`, `compile`, `check`), validates strict TypeScript +
// Vite production builds, tests strict non-hoisted `pnpm`, checks Three + snapDOM
// coexistence, and runs live Chrome runtime verification.
//
// Ownership: `instruments/consumer-smoke/` release-confidence harness.

import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { failureOf, writeFaultReport } from '../faultReport.mjs'
import { runBrowserChecks } from './browserCheck.mjs'
import { faultGate } from './faults.mjs'
import {
  writeNodenextProbe,
  writeS1App,
  writeS4App,
  writeS5App,
  writeStrictGpuDtsApp,
} from './fixtures.mjs'
import { writeCustomMaterials, writeNegativeMaterials } from './materialFixtures.mjs'
import { runPureNodeSsrChecks } from './ssrFixtures.mjs'

const here = import.meta.dirname
const repoRoot = path.resolve(here, '..', '..')
const args = new Set(process.argv.slice(2))
const runBrowser = !args.has('--no-browser')
// A deliberate fault, named by CONSUMER_SMOKE_FAULT, that the gate must fail on
// (faults.mjs).
const FAULT = process.env.CONSUMER_SMOKE_FAULT ?? ''
const FAULTS = Object.keys(faultGate.faults)
assert.ok(!FAULT || FAULTS.includes(FAULT), `CONSUMER_SMOKE_FAULT=${FAULT} is not one of ${FAULTS.join(', ')}`)
assert.ok(!(FAULT === 'root-renderer-init' && !runBrowser), 'CONSUMER_SMOKE_FAULT=root-renderer-init needs the browser run, which --no-browser skips')

// A consumer install starts from a copy of the repo's lockfile, so npm keeps
// each version it holds that the declared ranges accept. A release published
// since, or one the registry lists and cannot yet serve, then cannot reach
// those packages.
const lockPackages = JSON.parse(readFileSync(path.join(repoRoot, 'package-lock.json'), 'utf8')).packages
const seedPackages = Object.fromEntries(Object.entries(lockPackages).filter(([key, entry]) => key.startsWith('node_modules/') && !entry.link))

// An install spec at the version the lockfile holds at its root.
function locked(name) {
  const version = lockPackages[`node_modules/${name}`]?.version
  assert.ok(version, `package-lock.json holds no root version of ${name}`)
  return `${name}@${version}`
}

// Named exactly here: the lockfile holds no version of @webgpu/types, and newer
// majors of the rest than the gate checks. TypeScript 7's own WebGPU types
// collide with @webgpu/types.
const consumerVersions = { '@webgpu/types': '0.1.74', typescript: '5.9.3', vite: '7.3.8', '@vitejs/plugin-react': '4.7.0' }
const pinned = (name) => `${name}@${consumerVersions[name]}`

function writeConsumerManifest(dir, name) {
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
function seedLockfile(dir, name, specs) {
  const unnamed = (key) => {
    const dependency = key.split('node_modules/').pop()
    return optionalPeers.has(dependency) && !specs.some((spec) => spec.startsWith(`${dependency}@`))
  }
  const seeded = Object.fromEntries(Object.entries(seedPackages).filter(([key]) => !unnamed(key)))
  const lockfile = { name, lockfileVersion: 3, requires: true, packages: { '': { name }, ...seeded } }
  writeFileSync(path.join(dir, 'package-lock.json'), JSON.stringify(lockfile))
}

// status is null when the command did not exit on its own: a signal ended it,
// or it never started (error).
function runCmd(cwd, cmd, cmdArgs, label) {
  const res = spawnSync(cmd, cmdArgs, { cwd, encoding: 'utf8', env: { ...process.env } })
  return { ok: res.status === 0, status: res.status, signal: res.signal, error: res.error ?? null, stdout: res.stdout ?? '', stderr: res.stderr ?? '', label }
}

const describeExit = (res) => res.error ? `failed to start: ${res.error.message}` : res.signal ? `was ended by ${res.signal}` : `exited ${res.status}`

function must(res) {
  if (res.ok) return res
  throw new Error(`[${res.label}] ${describeExit(res)}\n--- stdout ---\n${res.stdout}\n--- stderr ---\n${res.stderr}`)
}

// A command expected to fail must exit 1 with its own diagnostic, so an
// unrelated failure, or a crash, cannot stand in for it.
function mustFailWith(res, diagnostic) {
  assert.equal(res.status, 1, `[${res.label}] must exit 1 and ${describeExit(res)}\n${res.stderr}`)
  assert.ok(res.stderr.includes(diagnostic), `[${res.label}] must report "${diagnostic}"; stderr:\n${res.stderr}`)
}

// The entry `munari check` reports for one generated file. Matched by outPath:
// the entry's name is the file name when the check fails and the manifest's
// name when it passes.
function checkedEntry(res, genFile) {
  const entry = JSON.parse(res.stdout).checked.find((checked) => path.basename(checked.outPath) === genFile)
  assert.ok(entry, `[${res.label}] reported no check of ${genFile}:\n${res.stdout}`)
  return entry
}

function inspectTarballs(packDir) {
  const files = readdirSync(packDir).filter((f) => f.endsWith('.tgz')).sort()
  assert.equal(files.length, 2, `Expected 2 tarballs in ${packDir}, got ${files.join(', ')}`)
  const libTgz = path.join(packDir, files.find((f) => f.startsWith('petepetrash-munari-0')))
  const cliTgz = path.join(packDir, files.find((f) => f.startsWith('petepetrash-munari-cli-')))
  assert.ok(existsSync(libTgz) && existsSync(cliTgz), 'Both library and CLI tarballs must exist')

  const cliEntries = must(runCmd(packDir, 'tar', ['-tvf', cliTgz], 'tar-cli')).stdout
  const binLine = cliEntries.split('\n').find((line) => line.endsWith('package/bin/munari.mjs'))
  assert.ok(binLine && binLine.includes('rwx'), `CLI bin/munari.mjs must be executable in tarball: ${binLine}`)
  assert.ok(!cliEntries.includes('.test.'), 'CLI tarball must not ship test files')
  assert.ok(cliEntries.includes('package/registry/materials/catalog.json'), 'CLI tarball must include registry catalog')

  const libEntries = must(runCmd(packDir, 'tar', ['-tvf', libTgz], 'tar-lib')).stdout
  assert.ok(!libEntries.includes('.test.'), 'Library tarball must not ship test files')
  return { libTgz, cliTgz }
}

// One install per consumer: a second one would start from a lockfile the first
// had pruned, and resolve the pruned packages afresh.
function installSeeded(dir, pkgs) {
  writeConsumerManifest(dir, 'consumer-app')
  seedLockfile(dir, 'consumer-app', pkgs)
  const res = must(runCmd(dir, 'npm', ['install', '--no-audit', '--no-fund', '--prefer-offline', ...pkgs], `npm install (${path.basename(dir)})`))
  assert.ok(!res.stderr.includes('EBADENGINE') && !res.stderr.includes('peer dep'), `Unexpected install warning: ${res.stderr}`)
}

function scanBuiltAssets(distDir, forbidden) {
  const assetsDir = path.join(distDir, 'assets')
  const jsFiles = readdirSync(assetsDir).filter((f) => f.endsWith('.js'))
  assert.ok(jsFiles.length > 0, 'Vite build produced no JS bundles')
  for (const file of jsFiles) {
    const code = readFileSync(path.join(assetsDir, file), 'utf8')
    for (const token of forbidden) {
      assert.ok(!code.includes(token), `Bundle ${file} unexpectedly contains forbidden token ${token}`)
    }
  }
}

function runS1S2S3(workDir, libTgz, cliTgz) {
  const dir = path.join(workDir, 's1-gpu')
  mkdirSync(dir, { recursive: true })
  installSeeded(dir, [locked('react'), locked('react-dom'), libTgz, pinned('vite'), pinned('@vitejs/plugin-react'), pinned('typescript'), locked('@types/react'), locked('@types/react-dom'), cliTgz])

  assert.equal(existsSync(path.join(dir, 'node_modules/three')), false, 'three must not be installed in /gpu consumer')
  assert.equal(existsSync(path.join(dir, 'node_modules/@react-three/fiber')), false, 'R3F must not be installed in /gpu consumer')
  assert.equal(existsSync(path.join(dir, 'node_modules/@zumer/snapdom')), false, 'snapdom must not be installed by default')

  const npx = (cmdArgs, label) => runCmd(dir, 'npx', ['--no-install', ...cmdArgs], label)
  must(npx(['munari', '--help'], 'munari --help'))
  must(npx(['munari', 'init'], 'munari init'))
  const listOut = JSON.parse(must(npx(['munari', 'list', '--json'], 'munari list')).stdout)
  assert.equal(listOut.materials.length, 14, 'Expected 14 materials in packaged CLI catalog')

  const infoOut = JSON.parse(must(npx(['munari', 'info', '--json'], 'munari info')).stdout)
  assert.ok(infoOut.compilerAbi && infoOut.skillPath && existsSync(infoOut.skillPath), 'munari info missing ABI or packaged SKILL.md')

  must(npx(['munari', 'add', 'all'], 'munari add all'))
  must(npx(['munari', 'add', 'finishes', 'behaviors'], 'munari add tools'))
  must(npx(['munari', 'add', 'glass-refract', '--no-source', '--dir', 'src/compiled-only'], 'munari add --no-source'))

  writeCustomMaterials(dir)
  must(npx(['munari', 'compile'], 'munari compile custom'))
  must(npx(['munari', 'check'], 'munari check'))
  must(npx(['munari', 'check', '--deep'], 'munari check --deep'))

  const rimGen = readFileSync(path.join(dir, 'src/materials/customRim.material.gen.ts'), 'utf8')
  assert.ok(!rimGen.includes('typegpu'), 'Compiled manifest must not reference typegpu')
  const waveGen = readFileSync(path.join(dir, 'src/materials/customWave.material.gen.ts'), 'utf8')
  assert.ok(waveGen.includes('deformsVertices: true'), 'Vertex-deforming manifest must emit deformsVertices: true')
  assert.ok(waveGen.includes('"name":"aShift","location":2'), 'Wave manifest must infer @location(2) aShift')

  // Drift detection + recovery
  const wavePath = path.join(dir, 'src/materials/customWave.material.ts')
  const waveGenPath = path.join(dir, 'src/materials/customWave.material.gen.ts')
  if (FAULT === 'missing-gen') rmSync(waveGenPath)
  else writeFileSync(waveGenPath, `${waveGen}\n// drifted\n`, 'utf8')
  const driftRes = npx(['munari', 'check', wavePath], 'munari check drift')
  assert.equal(driftRes.status, 1, `munari check must fail on drifted .gen.ts and ${describeExit(driftRes)}`)
  assert.equal(checkedEntry(driftRes, 'customWave.material.gen.ts').reason, 'stale', 'munari check must name the drifted manifest stale')
  must(npx(['munari', 'compile', wavePath], 'munari recompile'))
  assert.equal(checkedEntry(must(npx(['munari', 'check', wavePath], 'munari check recompiled')), 'customWave.material.gen.ts').reason, 'up-to-date')

  // Negative diagnostics
  const negDir = writeNegativeMaterials(dir)
  for (const [file, diagnostic] of [
    ['implicit.material.ts', 'implicit TypeGPU conversion warning'],
    ['badStatic.material.ts', 'WGSL missing @group(1) @binding(2)'],
    ['doubleEotf.material.ts', "sampleViewFormat 'rgba8unorm-srgb'"],
  ]) {
    const compiled = FAULT === 'unrelated-failure' ? path.join(negDir, `missing-${file}`) : path.join(negDir, file)
    mustFailWith(npx(['munari', 'compile', compiled], `neg compile ${file}`), diagnostic)
  }

  writeS1App(dir)
  must(npx(['tsc', '--noEmit'], 'S1 tsc --noEmit (bundler, skipLibCheck=false)'))
  const nodenextCfg = writeNodenextProbe(dir)
  must(npx(['tsc', '--noEmit', '-p', nodenextCfg], 'S1 tsc --noEmit (nodenext)'))
  must(npx(['vite', 'build'], 'S1 vite build'))
  scanBuiltAssets(path.join(dir, 'dist'), ['three/webgpu', '@react-three/fiber', 'typegpu', '@munari/core'])

  return path.join(dir, 'dist')
}

function runStrictGpuDtsCheck(workDir, s1Dir, libTgz) {
  const dir = path.join(workDir, 's1-strict-dts')
  mkdirSync(dir, { recursive: true })
  installSeeded(dir, [locked('react'), locked('react-dom'), libTgz, pinned('typescript'), locked('@types/react'), locked('@types/react-dom'), pinned('@webgpu/types')])
  assert.equal(existsSync(path.join(dir, 'node_modules/three')), false, 'strict /gpu consumer must not install three')
  mkdirSync(path.join(dir, 'src/materials'), { recursive: true })
  for (const file of readdirSync(path.join(s1Dir, 'src/materials'))) {
    if (file.endsWith('.material.gen.ts')) {
      cpSync(path.join(s1Dir, 'src/materials', file), path.join(dir, 'src/materials', file))
    }
  }
  cpSync(path.join(s1Dir, 'src/munari'), path.join(dir, 'src/munari'), { recursive: true })
  writeStrictGpuDtsApp(dir)
  must(runCmd(dir, 'npx', ['--no-install', 'tsc', '--noEmit'], 'strict /gpu tsc --noEmit (skipLibCheck=false)'))
}

function findPnpmBin() {
  const candidates = ['pnpm', path.join(process.env.HOME ?? '', 'Library/pnpm/pnpm')].filter(Boolean)
  for (const bin of candidates) {
    const check = spawnSync(bin, ['--version'], { cwd: tmpdir(), encoding: 'utf8' })
    if (check.status === 0) return bin
  }
  return null
}

function runStrictNestedCheck(workDir, libTgz, cliTgz) {
  const dir = path.join(workDir, 's6-nested')
  mkdirSync(dir, { recursive: true })
  writeConsumerManifest(dir, 'strict-consumer')
  must(runCmd(dir, 'npm', ['install', '--install-strategy=nested', '--no-audit', '--no-fund', '--prefer-offline', locked('react'), locked('react-dom'), libTgz], 'nested install lib'))
  must(runCmd(dir, 'npm', ['install', '--install-strategy=nested', '--no-audit', '--no-fund', '--prefer-offline', '-D', cliTgz], 'nested install cli'))
  must(runCmd(dir, 'npx', ['--no-install', 'munari', 'add', 'foil'], 'nested munari add foil'))
  const foilPath = path.join(dir, 'src/materials/foil.material.ts')
  must(runCmd(dir, 'npx', ['--no-install', 'munari', 'compile', foilPath], 'nested munari compile'))
  must(runCmd(dir, 'npx', ['--no-install', 'munari', 'check', '--deep', foilPath], 'nested munari check --deep'))

  const pnpmBin = findPnpmBin()
  let pnpmTested = false
  if (pnpmBin) {
    const pDir = path.join(workDir, 's6-pnpm')
    mkdirSync(pDir, { recursive: true })
    writeConsumerManifest(pDir, 'pnpm-consumer')
    must(runCmd(pDir, pnpmBin, ['add', locked('react'), locked('react-dom'), libTgz], 'pnpm add lib'))
    must(runCmd(pDir, pnpmBin, ['add', '-D', cliTgz], 'pnpm add -D cli'))
    must(runCmd(pDir, pnpmBin, ['exec', 'munari', 'add', 'foil'], 'pnpm munari add foil'))
    const pFoil = path.join(pDir, 'src/materials/foil.material.ts')
    must(runCmd(pDir, pnpmBin, ['exec', 'munari', 'compile', pFoil], 'pnpm munari compile'))
    must(runCmd(pDir, pnpmBin, ['exec', 'munari', 'check', '--deep', pFoil], 'pnpm munari check --deep'))
    pnpmTested = true
  }
  return { nestedCompileOk: true, pnpmTested }
}

function runS4Three(workDir, libTgz, cliTgz) {
  const dir = path.join(workDir, 's4-three')
  mkdirSync(dir, { recursive: true })
  installSeeded(dir, [locked('react'), locked('react-dom'), locked('three'), locked('@react-three/fiber'), libTgz, pinned('vite'), pinned('@vitejs/plugin-react'), pinned('typescript'), locked('@types/react'), locked('@types/react-dom'), locked('@types/three'), cliTgz])
  must(runCmd(dir, 'npx', ['--no-install', 'munari', 'add', 'glass', 'focus-orbit', 'finishes'], 'S4 munari add'))
  writeS4App(dir)
  if (FAULT === 'root-renderer-init') breakRootRendererInit(dir)
  must(runCmd(dir, 'npx', ['--no-install', 'tsc', '--noEmit'], 'S4 tsc --noEmit'))
  must(runCmd(dir, 'npx', ['--no-install', 'vite', 'build'], 'S4 vite build'))
  return dir
}

// The fault root-renderer-init: the installed package's root renderer throws
// where it starts, so only a browser run can see it. The published package
// root is packages/react/dist, one module per source file.
function breakRootRendererInit(dir) {
  const factory = path.join(dir, 'node_modules/@petepetrash/munari/primitives/surface/surfaceRendererFactory.js')
  const marker = 'await renderer.init();'
  const code = readFileSync(factory, 'utf8')
  assert.equal(code.split(marker).length, 2, `root-renderer-init needs one ${marker} in ${factory}`)
  writeFileSync(factory, code.replace(marker, 'throw new Error("consumer-smoke fault root-renderer-init");'), 'utf8')
}

function runS5Snapdom(workDir, libTgz) {
  const dir = path.join(workDir, 's5-snapdom')
  mkdirSync(dir, { recursive: true })
  installSeeded(dir, [locked('react'), locked('react-dom'), locked('@zumer/snapdom'), libTgz, pinned('vite'), pinned('@vitejs/plugin-react'), pinned('typescript'), locked('@types/react'), locked('@types/react-dom')])
  writeS5App(dir)
  must(runCmd(dir, 'npx', ['--no-install', 'tsc', '--noEmit'], 'S5 tsc --noEmit'))
  must(runCmd(dir, 'npx', ['--no-install', 'vite', 'build'], 'S5 vite build'))
  scanBuiltAssets(path.join(dir, 'dist'), ['@react-three/fiber', 'typegpu', '@munari/core'])
  return path.join(dir, 'dist')
}

// Each stage the gate finished, and the one a throw stopped, for the fault
// report (faultReport.mjs). The gate stops at its first failure.
const stages = []
let current = 'pack'
async function stage(label, run) {
  current = label
  const value = await run()
  stages.push({ label, failure: null })
  return value
}

async function main() {
  const libDist = path.join(repoRoot, 'packages/react/dist')
  const cliDist = path.join(repoRoot, 'packages/cli/dist')
  assert.ok(existsSync(path.join(libDist, 'package.json')), 'packages/react/dist missing — run `npm run build` first')
  assert.ok(existsSync(path.join(cliDist, 'package.json')), 'packages/cli/dist missing — run `npm run build` first')

  const workDir = mkdtempSync(path.join(tmpdir(), 'munari-consumer-smoke-'))
  try {
    const packDir = path.join(workDir, 'packs')
    mkdirSync(packDir, { recursive: true })
    must(runCmd(repoRoot, 'npm', ['pack', libDist, '--pack-destination', packDir], 'npm pack react/dist'))
    must(runCmd(repoRoot, 'npm', ['pack', cliDist, '--pack-destination', packDir], 'npm pack cli/dist'))
    const { libTgz, cliTgz } = inspectTarballs(packDir)
    stages.push({ label: current, failure: null })

    const s1Dist = await stage('S1 to S3 install', () => runS1S2S3(workDir, libTgz, cliTgz))
    await stage('strict /gpu types', () => runStrictGpuDtsCheck(workDir, path.dirname(s1Dist), libTgz))
    const nested = await stage('strict nested install', () => runStrictNestedCheck(workDir, libTgz, cliTgz))
    const s4Dir = await stage('S4 install', () => runS4Three(workDir, libTgz, cliTgz))
    const ssrSummary = await stage('server rendering', () => runPureNodeSsrChecks(path.dirname(s1Dist), s4Dir, runCmd, must))
    const s5Dist = await stage('S5 install', () => runS5Snapdom(workDir, libTgz))

    const browserSummary = runBrowser ? await runBrowserChecks({ s1Dist, s4Dist: path.join(s4Dir, 'dist'), s5Dist }, stage) : null
    console.log(JSON.stringify({ ok: true, s1Dist, nested, ssrSummary, browserSummary }, null, 2))
  } catch (error) {
    stages.push({ label: current, failure: failureOf(error) })
    throw error
  } finally {
    if (process.env.KEEP_TMP !== '1') {
      rmSync(workDir, { recursive: true, force: true })
    } else {
      console.log(`KEEP_TMP=1 preserving ${workDir}`)
    }
    writeFaultReport(FAULT, stages)
  }
}

await main()
