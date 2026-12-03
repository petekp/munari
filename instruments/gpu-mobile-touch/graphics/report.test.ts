import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'

const command = fileURLToPath(new URL('./report.mjs', import.meta.url))

function card(row: number, code: number, frames: number) {
  return { row, id: row + 1, code, frames, scene: true }
}

function downVideo(before: ReturnType<typeof card>[], after: ReturnType<typeof card>[], elapsed = 165) {
  const images = [
    { at: 0, top: 0, stage: 'touch', rows: before },
    { at: elapsed, top: 40, stage: 'touch', rows: after },
  ]
  const directory = mkdtempSync(path.join(tmpdir(), 'munari-movie-report-'))
  try {
    const file = path.join(directory, 'trial.json')
    writeFileSync(file, JSON.stringify({ frames: [], images }))
    const output = execFileSync(process.execPath, [command, file], { encoding: 'utf8' })
    return JSON.parse(output).stages.touch.downVideo
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
}

it('requires the movie frames in both GPU cards to change even while both original players advance', () => {
  const before = [card(0, 63, 10), card(1, 12, 20)]
  const advancing = downVideo(before, [card(0, 3, 14), card(1, 16, 24)])
  const oneFrozen = downVideo(before, [card(0, 63, 14), card(1, 16, 24)])
  expect(advancing).toMatchObject({ coveredPairs: 1, twoSources: 1, twoPictures: 1 })
  expect(oneFrozen).toMatchObject({ coveredPairs: 1, twoSources: 1, twoPictures: 0 })
})

it('accounts for missing row overlap, wrong shader IDs and long gaps as distinct omissions', () => {
  const before = [card(0, 12, 20), card(1, 12, 20)]
  const after = [card(0, 16, 24), card(1, 16, 24)]
  expect(downVideo(before, [card(1, 16, 24), card(2, 16, 24)]))
    .toMatchObject({ tooFewSharedRows: 1, coveredPairs: 0 })
  expect(downVideo(before, [card(0, 16, 24), { ...card(1, 16, 24), id: 1 }]))
    .toMatchObject({ missingGpuEvidence: 1, coveredPairs: 0 })
  expect(downVideo(before, after, 500)).toMatchObject({ pairsOver400Ms: 1, coveredPairs: 0 })
})
