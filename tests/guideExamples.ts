import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import * as whyExamples from '../apps/lab/src/scenes/why/whySnippets'

interface GuideExample { readonly guide: string; readonly line: number; readonly lang: 'ts' | 'tsx'; readonly code: string }

function guideExamples(root: string, guides: readonly string[]): GuideExample[] {
  const examples: GuideExample[] = []
  for (const guide of guides) {
    const text = readFileSync(join(root, guide), 'utf8')
    for (const match of text.matchAll(/```(tsx?)\n([\s\S]*?)```/g)) {
      const code = match[2] ?? ''
      const line = text.slice(0, match.index).split('\n').length + 1
      examples.push({ guide, line, lang: match[1] === 'ts' ? 'ts' : 'tsx', code })
    }
  }
  for (const [name, code] of Object.entries(whyExamples)) {
    examples.push({ guide: 'Why Munari / ' + name, line: 1, lang: 'tsx', code })
  }
  return examples
}

const generatedMaterials = new Map([
  ['docs/gpu-runtime.md', 'ring.material.gen'],
  ['packages/cli/SKILL.md', 'customFinish.material.gen'],
])

function compile(root: string, guides: readonly string[], directory: string): string[] {
  const examples = guideExamples(root, guides)
  const starter = examples.find(example => example.guide === 'README.md' && example.code.includes("from '@petepetrash/munari/gpu'"))
  if (!starter) throw new Error('missing README /gpu example')
  const sources = new Map<string, GuideExample>()
  const presets = join(root, 'registry/materials')
  const materials = join(directory, 'materials')
  mkdirSync(materials)
  copyFileSync(join(root, 'registry/finishes/finishes.ts'), join(directory, 'finishes.ts'))
  for (const file of readdirSync(presets).filter(file => file.endsWith('.material.gen.ts'))) {
    copyFileSync(join(presets, file), join(materials, file))
  }
  examples.forEach((example, index) => {
    const name = example === starter ? 'Example.tsx' : `example${index}.${example.lang}`
    sources.set(name, example)
    writeFileSync(join(directory, name), `export {}\n${example.code}`)
    const shared = example.code.match(/^\/\/ (\w+\.tsx?)\n/)?.[1]
    if (shared && example.guide === 'docs/surface-effects.md') {
      writeFileSync(join(directory, shared), example.code)
    }
  })
  writeFileSync(join(directory, 'styles.d.ts'), "declare module '*.css'\n")
  writeFileSync(join(directory, 'tsconfig.json'), JSON.stringify({
    extends: join(root, 'tsconfig.json'),
    compilerOptions: { noUnusedLocals: false, noUnusedParameters: false },
    include: ['*.ts', '*.tsx', 'styles.d.ts'],
  }))
  const run = spawnSync(join(root, 'node_modules/.bin/tsc'), ['-p', directory, '--pretty', 'false'], { cwd: root, encoding: 'utf8' })
  const problems = run.stdout.split('\n').flatMap((line) => {
    const error = line.match(/((?:example\d+|Example)\.tsx?)\((\d+),\d+\): error (TS\d+): (.*)$/)
    if (!error) return line.includes('error') ? [line] : []
    const [, name = '', row = '0', code = '', message = ''] = error
    const example = sources.get(name)
    const material = code === 'TS2307' ? message.match(/'\.\/(\w+\.material\.gen)'/)?.[1] : undefined
    if (material && example && generatedMaterials.get(example.guide) === material) return []
    return [`${example?.guide}:${(example?.line ?? 0) + Number(row) - 2}: ${code} ${message}`]
  })
  if (run.error) throw run.error
  if (run.signal) throw new Error(`TypeScript stopped with ${run.signal}`)
  if (run.status !== 0 && !run.stdout.includes('error TS')) {
    throw new Error(`TypeScript exited with ${run.status}: ${run.stderr || run.stdout}`)
  }
  return problems
}

export function typecheckGuideExamples(root: string, guides: readonly string[]): string[] {
  const cache = join(root, 'node_modules/.cache')
  mkdirSync(cache, { recursive: true })
  const directory = mkdtempSync(join(cache, 'munari-guide-examples-'))
  try {
    return compile(root, guides, directory)
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
}
