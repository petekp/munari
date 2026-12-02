// Lab scenes that build node materials — which scenes the shader gate opens,
// and which scene owns each module, read from the lab's own scene registry.
//
// A folder that imports `three/tsl` is not a scene that builds node materials.
// The refraction folder holds three node modules, yet its scene draws on
// Munari's GPU entry and never loads three; Gallery imports them (2026-12-02).
// So a scene is what its registered entries import, and a module belongs to
// the scene whose page reaches it.
//
// run.mjs opens the scenes and asks the page which files built each compiled
// shader; this module only reads source files.

import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'

// A scene's page is what its entry modules import, followed through every
// relative and `@/` import. The entries are the modules in the scene's folder
// that the lab outside the scene folders imports, which is how App.tsx and
// its siblings register each scene. A scene owns the modules in its folder
// that its page reaches, and a module in another scene's folder that the
// other scene's page never reaches (Gallery's refraction material, whose
// own scene draws on the GPU entry without three).
export function nodeMaterialScenes(labRoot) {
  const srcDir = path.join(labRoot, 'src')
  const scenesDir = path.join(srcDir, 'scenes')
  const isSource = (file) => /\.tsx?$/.test(file) && !/\.test\.tsx?$/.test(file)
  const labFiles = readdirSync(srcDir, { recursive: true })
    .map((file) => path.join(srcDir, file))
    .filter(isSource)
  const labFileSet = new Set(labFiles)
  const SPECIFIER = /(?:\bfrom\s+|\bimport\s*\(\s*|\bimport\s+)'([^']+)'/g
  const importsOf = new Map(
    labFiles.map((file) => {
      const resolved = []
      for (const [, spec] of readFileSync(file, 'utf8').matchAll(SPECIFIER)) {
        const base = spec.startsWith('.') ? path.resolve(path.dirname(file), spec) : spec.startsWith('@/') ? path.join(srcDir, spec.slice(2)) : null
        if (!base) continue
        const hit = [base, `${base}.ts`, `${base}.tsx`, path.join(base, 'index.ts'), path.join(base, 'index.tsx')].find((c) => labFileSet.has(c))
        if (hit) resolved.push(hit)
      }
      return [file, resolved]
    }),
  )
  const sceneOf = (file) => (file.startsWith(scenesDir + path.sep) ? path.relative(scenesDir, file).split(path.sep)[0] : null)
  const reach = (entries) => {
    const seen = new Set(entries)
    for (const file of seen) for (const next of importsOf.get(file)) seen.add(next)
    return seen
  }
  const entriesOf = new Map()
  for (const file of labFiles) {
    if (sceneOf(file)) continue
    for (const imported of importsOf.get(file)) {
      const scene = sceneOf(imported)
      if (scene) entriesOf.set(scene, [...(entriesOf.get(scene) ?? []), imported])
    }
  }
  const pageOf = new Map([...entriesOf].map(([scene, entries]) => [scene, reach(entries)]))
  const ownersOf = new Map()
  for (const [scene, page] of pageOf) {
    for (const file of page) {
      const home = sceneOf(file)
      if (!home || (home !== scene && pageOf.get(home)?.has(file))) continue
      ownersOf.set(file, [...(ownersOf.get(file) ?? []), scene])
    }
  }

  // A scene builds node materials when a module it owns imports a value from
  // `three/tsl`. Type-only imports and tests do not count.
  const TSL_VALUE_IMPORT = /^import\s+(?!type\b)[^;]*?from\s+'three\/tsl'/m
  const tslFiles = labFiles.filter((file) => sceneOf(file) && TSL_VALUE_IMPORT.test(readFileSync(file, 'utf8')))
  const nodeScenes = [...new Set(tslFiles.flatMap((file) => ownersOf.get(file) ?? []))].sort()
  const unreached = tslFiles.filter((file) => !ownersOf.has(file)).map((file) => path.relative(scenesDir, file))
  if (nodeScenes.length === 0) throw new Error(`no scene under ${scenesDir} builds node materials`)

  // three's stack frames keep only a file's name. Lab module names are unique
  // repo-wide (AGENTS.md, Naming); a name two modules of these scenes share
  // would credit the wrong scene, so it fails the gate.
  const ownersByName = new Map()
  for (const [file, scenes] of ownersOf) {
    if (!scenes.some((scene) => nodeScenes.includes(scene))) continue
    const name = path.basename(file)
    if (ownersByName.has(name)) throw new Error(`two scene modules are named ${name}`)
    ownersByName.set(name, scenes)
  }
  return { nodeScenes, ownersByName, unreached }
}
