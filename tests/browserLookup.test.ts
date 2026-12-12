import { readFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { parseSync, Visitor } from 'vite'
import { sourceFiles } from './sourceFiles'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

describe('browser lookup', () => {
  const chromeInstallPath = /Google Chrome\.app|\/usr\/bin\/(google-chrome|chromium)/
  const lookupOwner = join('instruments', 'findChrome.mjs')

  it('keeps Chrome install paths in instruments/findChrome.mjs', () => {
    const files = sourceFiles(join(ROOT, 'instruments'), /\.(mjs|ts)$/).map(file => relative(ROOT, file))
    expect(files).toContain(lookupOwner)
    const named = files.filter(file =>
      file !== lookupOwner &&
      chromeInstallPath.test(readFileSync(join(ROOT, file), 'utf8')),
    )
    expect(named).toEqual([])
  })

  it('launches Chrome only through launchChrome', () => {
    const direct: string[] = []
    for (const file of sourceFiles(join(ROOT, 'instruments'), /\.(mjs|ts)$/)) {
      if (relative(ROOT, file) === lookupOwner) continue
      const text = readFileSync(file, 'utf8')
      if (!text.includes('.launch(')) continue
      new Visitor({
        CallExpression: node => {
          const callee = node.callee
          if (callee.type !== 'MemberExpression' || callee.property.type !== 'Identifier' || callee.property.name !== 'launch') return
          if (callee.object.type === 'Identifier' && callee.object.name === 'puppeteer') direct.push(relative(ROOT, file))
        },
      }).visit(parseSync(file, text).program)
    }
    expect(direct).toEqual(['instruments/idle-render/pageProbe.mjs'])
  })

  it('imports each lookup function a runner calls', () => {
    const lookupNames = ['findChrome', 'requireChrome', 'launchChrome']
    const missing: string[] = []
    for (const file of sourceFiles(join(ROOT, 'instruments'), /\.mjs$/)) {
      const text = readFileSync(file, 'utf8')
      const imported = new Set<string>()
      new Visitor({
        ImportDeclaration: node => {
          if (!node.source.value.endsWith('findChrome.mjs')) return
          for (const specifier of node.specifiers) imported.add(specifier.local.name)
        },
      }).visit(parseSync(file, text).program)
      for (const name of lookupNames) {
        if (text.includes(`${name}(`) && !imported.has(name) && !file.endsWith('findChrome.mjs')) {
          missing.push(`${relative(ROOT, file)} calls ${name}`)
        }
      }
    }
    expect(missing).toEqual([])
  })
})
