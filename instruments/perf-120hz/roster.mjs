// Workload roster discovery for 120 Hz performance coverage ledgers.
//
// Reads the authoritative demo catalog, compiled registry material catalog, and
// finish presets directly from disk so any newly added demo, material, or
// finish missing from a benchmark ledger fails coverage discovery.

import fs from 'node:fs'
import path from 'node:path'

const DEMOS_BLOCK_PATTERN = /export const DEMOS = \[([\s\S]*?)\] as const/
const ENTRY_ID_PATTERN = /\bid:\s*'([a-z0-9-]+)'/g
const FINISH_UNION_PATTERN = /export type FinishPreset =([\s\S]*?)\n\n/
const QUOTED_TOKEN_PATTERN = /'([a-z0-9-]+)'/g

export function discoverWorkloadRoster(repoRoot) {
  const sceneCatalogPath = path.join(repoRoot, 'apps', 'lab', 'src', 'components', 'sceneCatalog.ts')
  const materialCatalogPath = path.join(repoRoot, 'registry', 'materials', 'catalog.json')
  const finishesPath = path.join(repoRoot, 'registry', 'finishes', 'finishes.ts')

  const sceneSource = fs.readFileSync(sceneCatalogPath, 'utf8')
  const demosBlock = sceneSource.match(DEMOS_BLOCK_PATTERN)
  if (!demosBlock?.[1]) throw new Error('Could not locate DEMOS array in sceneCatalog.ts')
  const demos = []
  for (const match of demosBlock[1].matchAll(ENTRY_ID_PATTERN)) {
    if (match[1]) demos.push(match[1])
  }
  if (demos.length === 0) throw new Error('Discovered zero demos in sceneCatalog.ts')

  const materialCatalog = JSON.parse(fs.readFileSync(materialCatalogPath, 'utf8'))
  if (!Array.isArray(materialCatalog?.materials) || materialCatalog.materials.length === 0) {
    throw new Error('registry/materials/catalog.json must contain a non-empty materials array')
  }
  const materials = materialCatalog.materials.map((item, i) => {
    if (!item || !item.name || !item.runtime) {
      throw new Error(`Invalid material entry at index ${i} in catalog.json`)
    }
    return {
      name: String(item.name),
      runtime: String(item.runtime),
      needsBackdrop: Boolean(item.needsBackdrop),
    }
  })

  const finishesSource = fs.readFileSync(finishesPath, 'utf8')
  const unionMatch = finishesSource.match(FINISH_UNION_PATTERN)
  if (!unionMatch?.[1]) throw new Error('Could not locate FinishPreset union in finishes.ts')
  const finishes = []
  for (const match of unionMatch[1].matchAll(QUOTED_TOKEN_PATTERN)) {
    if (match[1]) finishes.push(match[1])
  }
  if (finishes.length === 0) throw new Error('Discovered zero finishes in finishes.ts')

  return {
    demos: [...new Set(demos)].sort(),
    materials: materials.sort((a, b) => a.name.localeCompare(b.name)),
    finishes: [...new Set(finishes)].sort(),
  }
}

export function checkLedgerCoverage(roster, entries) {
  const coveredDemos = new Set()
  const coveredMaterials = new Set()
  const coveredFinishes = new Set()

  for (const entry of entries) {
    if (entry.kind === 'demo') coveredDemos.add(entry.id)
    else if (entry.kind === 'material') coveredMaterials.add(entry.id)
    else if (entry.kind === 'finish') coveredFinishes.add(entry.id)
  }

  const missingDemos = roster.demos.filter((id) => !coveredDemos.has(id))
  const missingMaterials = roster.materials.map((m) => m.name).filter((name) => !coveredMaterials.has(name))
  const missingFinishes = roster.finishes.filter((name) => !coveredFinishes.has(name))

  return {
    ok: missingDemos.length === 0 && missingMaterials.length === 0 && missingFinishes.length === 0,
    missingDemos,
    missingMaterials,
    missingFinishes,
  }
}
