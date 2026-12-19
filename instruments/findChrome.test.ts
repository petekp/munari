import { execFile } from 'node:child_process'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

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

describe('the pinned Chrome version', () => {
  afterEach(() => vi.unstubAllEnvs())

  it('accepts full Chrome and chrome-headless-shell at the pinned version', async () => {
    vi.stubEnv('PINNED_CHROME_VERSION', '159.0.8154.107')
    const { requirePinnedVersion } = await import(helper)
    expect(() => requirePinnedVersion('Chrome/159.0.8154.107', '/opt/chrome')).not.toThrow()
    expect(() => requirePinnedVersion('HeadlessChrome/159.0.8154.107', '/opt/shell')).not.toThrow()
  })

  it('refuses a browser of another version', async () => {
    vi.stubEnv('PINNED_CHROME_VERSION', '159.0.8154.107')
    const { requirePinnedVersion } = await import(helper)
    expect(() => requirePinnedVersion('Chrome/159.0.8154.58', '/opt/runner-chrome')).toThrow(/runner-chrome is Chrome\/159\.0\.8154\.58, and PINNED_CHROME_VERSION pins 159\.0\.8154\.107/)
  })

  it('accepts any version when nothing is pinned', async () => {
    vi.stubEnv('PINNED_CHROME_VERSION', '')
    const { requirePinnedVersion } = await import(helper)
    expect(() => requirePinnedVersion('Chrome/160.0.1.2', '/opt/developer-chrome')).not.toThrow()
  })
})

describe('the headless shell', () => {
  afterEach(() => vi.unstubAllEnvs())

  it('is not the browser findChrome returns', async () => {
    vi.stubEnv('CHROME_HEADLESS_SHELL', process.execPath)
    vi.stubEnv('CHROME_PATH', '/opt/chrome')
    const { findChrome } = await import(helper)
    expect(findChrome()).toBe('/opt/chrome')
  })

  it('fails when CHROME_HEADLESS_SHELL names no file', async () => {
    vi.stubEnv('CHROME_HEADLESS_SHELL', '/no/such/chrome-headless-shell')
    const { requireHeadlessShell } = await import(helper)
    expect(() => requireHeadlessShell('probe:test')).toThrow(/does not exist/)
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
