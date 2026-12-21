import { describe, expect, it } from 'vitest'
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { hardDeadlineSeconds } from './hardDeadline.mjs'

const helper = pathToFileURL(path.join(import.meta.dirname, 'hardDeadline.mjs')).href
const knobsResize = pathToFileURL(path.join(import.meta.dirname, 'knobs-resize', 'run.mjs')).href
const runThatHangs = `
const { armHardDeadline } = await import(${JSON.stringify(helper)})
armHardDeadline(${JSON.stringify(knobsResize)}, (seconds) => console.log('stopped the browser at ' + seconds + ' s'))
setInterval(() => {}, 1000)
`

describe('a hard deadline', () => {
  it('ends a run still going at its deadline with exit 1, naming the script and stopping its browser first', () => {
    const run = spawnSync(process.execPath, ['--input-type=module', '-e', runThatHangs], {
      env: { ...process.env, HARD_DEADLINE_S: '0.2' },
      encoding: 'utf8',
      timeout: 10_000,
    })
    expect(run.status).toBe(1)
    expect(run.stderr).toContain('knobs-resize/run.mjs: hard 0.2 s deadline hit')
    expect(run.stdout).toContain('stopped the browser at 0.2 s')
  })

  it('cannot be armed by a script with no slowest CI pass', () => {
    expect(() => hardDeadlineSeconds('new-gate/run.mjs', {})).toThrow('new-gate/run.mjs has no slowest CI pass')
  })
})
