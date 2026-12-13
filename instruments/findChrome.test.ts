import { execFile } from 'node:child_process'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const helper = path.join(import.meta.dirname, 'findChrome.mjs')

function runnerWhoseChildLeavesAHolder(release: boolean): Promise<{ exited: boolean, ms: number }> {
  const script = `
    import { spawn } from 'node:child_process'
    import readline from 'node:readline'
    import { releaseOutput } from ${JSON.stringify(helper)}
    const child = spawn('sh', ['-c', 'sleep 20 & echo started'], { stdio: 'pipe' })
    readline.createInterface({ input: child.stdout })
    readline.createInterface({ input: child.stderr })
    ${release ? 'releaseOutput(child)' : ''}
    child.on('exit', () => console.log('child exited'))
  `
  const started = performance.now()
  return new Promise((resolve) => {
    execFile(process.execPath, ['--input-type=module', '-e', script], { timeout: 6000 }, (error) => {
      resolve({ exited: error === null, ms: performance.now() - started })
    })
  })
}

describe('launchChrome', () => {
  it('refuses a launch signal, which would close the browser whenever it aborts', async () => {
    const { launchChrome } = await import(helper)
    await expect(launchChrome({ signal: new AbortController().signal })).rejects.toThrow(/launch signal closes the browser/)
  })
})

describe('releaseOutput', () => {
  it('lets the runner exit while a process its child started still holds the output pipes', async () => {
    const { exited, ms } = await runnerWhoseChildLeavesAHolder(true)
    expect(exited).toBe(true)
    expect(ms).toBeLessThan(5000)
  })

  it('shows the runner held open when the output is not released', async () => {
    const { exited } = await runnerWhoseChildLeavesAHolder(false)
    expect(exited).toBe(false)
  }, 10_000)
})
