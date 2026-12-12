import { mkdtempSync, mkdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createServer, type ViteDevServer } from 'vite'
import { watchSourceChanges } from './sourceChanges'

let server: ViteDevServer | null = null
let root = ''

afterEach(async () => {
  await server?.close()
  server = null
  rmSync(root, { recursive: true, force: true })
})

async function serve() {
  root = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'source-changes-')))
  writeFileSync(path.join(root, 'index.html'), '<script type="module" src="/main.js"></script>')
  writeFileSync(path.join(root, 'main.js'), 'export const a = 1')
  mkdirSync(path.join(root, 'out'))
  server = await createServer({ root, configFile: false, logLevel: 'silent', server: { port: 0, hmr: false } })
  await new Promise<void>((resolve) => server?.watcher.once('ready', () => resolve()))
  return server
}

async function settle(read: () => readonly string[], expected: number) {
  for (let waited = 0; waited < 5000 && read().length < expected; waited += 50) await new Promise((resolve) => setTimeout(resolve, 50))
  await new Promise((resolve) => setTimeout(resolve, 300))
}

describe('watchSourceChanges', () => {
  it('names a source edited, added and removed after the server started', async () => {
    const watched = await serve()
    const changed = watchSourceChanges(watched, root, { ignored: [path.join(root, 'out')] })
    writeFileSync(path.join(root, 'main.js'), 'export const a = 2')
    writeFileSync(path.join(root, 'extra.js'), 'export const b = 1')
    rmSync(path.join(root, 'index.html'))
    await settle(changed, 3)
    expect(changed()).toEqual(expect.arrayContaining(['extra.js', 'index.html', 'main.js']))
  })

  it('names nothing for files written under an ignored directory', async () => {
    const watched = await serve()
    const changed = watchSourceChanges(watched, root, { ignored: [path.join(root, 'out')] })
    writeFileSync(path.join(root, 'out', 'frame.png'), 'x')
    writeFileSync(path.join(root, 'main.js'), 'export const a = 3')
    await settle(changed, 1)
    expect(changed()).toContain('main.js')
    expect(changed()).not.toContain(path.join('out', 'frame.png'))
  })
})
