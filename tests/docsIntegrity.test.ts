// Canonical documentation link, release-tag, and npm-script integrity check.
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { AGENT_PROMPT } from '../apps/lab/src/components/agentPrompt'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const BLOB_PREFIX = 'https://github.com/petekp/munari/blob/'
const STAGED_PACKAGE_FILES = new Set([
  'README.md',
  'LICENSE',
  'CHANGELOG.md',
  'llms.txt',
  '.agents/skills/munari/SKILL.md',
])

const rootPkg: { scripts: Record<string, string> } = JSON.parse(
  readFileSync(join(ROOT, 'package.json'), 'utf8'),
)
const reactPkg: { version: string; scripts: Record<string, string> } = JSON.parse(
  readFileSync(join(ROOT, 'packages/react/package.json'), 'utf8'),
)
const labPkg: { scripts: Record<string, string> } = JSON.parse(
  readFileSync(join(ROOT, 'apps/lab/package.json'), 'utf8'),
)

function stripFencedCode(markdown: string): string {
  return markdown.replace(/```[\s\S]*?```/g, '')
}

function subdirReadmes(dir: string): string[] {
  return readdirSync(join(ROOT, dir), { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && existsSync(join(ROOT, dir, entry.name, 'README.md')))
    .map((entry) => `${dir}/${entry.name}/README.md`)
}

function canonicalDocs(): string[] {
  const docsDir = readdirSync(join(ROOT, 'docs'))
    .filter((name) => name.endsWith('.md'))
    .map((name) => `docs/${name}`)
  return [
    'AGENTS.md',
    'CLAUDE.md',
    'CONTEXT.md',
    'CHANGELOG.md',
    'README.md',
    'ALL-DEMO-API.md',
    'llms.txt',
    '.agents/skills/munari/SKILL.md',
    'apps/lab/README.md',
    'instruments/README.md',
    'instruments/probes.md',
    'registry/README.md',
    'tests/conformance/README.md',
    'tools/oxlint/anti-slop/README.md',
    'tools/oxlint/no-tautological-absence/README.md',
    ...docsDir,
    ...readdirSync(join(ROOT, 'docs/decisions'))
      .filter((name) => name.endsWith('.md'))
      .map((name) => `docs/decisions/${name}`),
    ...readdirSync(join(ROOT, 'docs/platform'))
      .filter((name) => name.endsWith('.md'))
      .map((name) => `docs/platform/${name}`),
    ...subdirReadmes('instruments'),
    ...subdirReadmes('registry'),
  ]
}

function checkBlobTarget(rel: string, rawTarget: string): string[] {
  const errors: string[] = []
  const rest = rawTarget.slice(BLOB_PREFIX.length).split('#')[0] ?? ''
  const slash = rest.indexOf('/')
  const ref = slash >= 0 ? rest.slice(0, slash) : rest
  const repoPath = slash >= 0 ? rest.slice(slash + 1) : ''
  const isPublishedFile = rel === 'README.md' || rel === 'llms.txt'
  const isReleaseOrMain = ref === `v${reactPkg.version}` || ref === 'main'
  if (isPublishedFile && !isReleaseOrMain) {
    errors.push(`${rel}: expected tag v${reactPkg.version} or main, got ${rawTarget}`)
  }
  if (repoPath && !existsSync(join(ROOT, repoPath))) {
    errors.push(`${rel}: missing blob target ${repoPath} in ${rawTarget}`)
  }
  return errors
}

function checkDocLink(rel: string, full: string, rawTarget: string): string[] {
  if (!rawTarget || rawTarget.startsWith('#') || rawTarget.startsWith('mailto:')) return []
  if (rawTarget.startsWith(BLOB_PREFIX)) return checkBlobTarget(rel, rawTarget)
  if (/^https?:\/\//.test(rawTarget)) return []
  const pathOnly = rawTarget.split('#')[0] ?? ''
  if (!pathOnly) return []

  if (rel === 'README.md' || rel === 'llms.txt') {
    return STAGED_PACKAGE_FILES.has(pathOnly)
      ? []
      : [`${rel}: unstaged relative link ${rawTarget} (use a v${reactPkg.version} or main GitHub blob URL)`]
  }
  return existsSync(resolve(dirname(full), pathOnly))
    ? []
    : [`${rel}: missing local target ${rawTarget}`]
}

describe('canonical documentation integrity', () => {
  it('resolves all local relative links and GitHub release-tag blob links', () => {
    const broken: string[] = []
    const linkPattern = /\[[^\]]*\]\(([^)]+)\)/g

    for (const rel of canonicalDocs()) {
      const full = join(ROOT, rel)
      const text = stripFencedCode(readFileSync(full, 'utf8'))
      for (const match of text.matchAll(linkPattern)) {
        broken.push(...checkDocLink(rel, full, (match[1] ?? '').trim()))
      }
    }

    expect(broken).toEqual([])
  })

  it('keeps llms.txt version prose aligned with packages/react version', () => {
    const llms = readFileSync(join(ROOT, 'llms.txt'), 'utf8')
    const versions = [...llms.matchAll(/\bv\d+\.\d+\.\d+\b/g)].map((m) => m[0])
    expect(versions.length).toBeGreaterThan(0)
    expect(new Set(versions)).toEqual(new Set([`v${reactPkg.version}`]))
  })

  it('references only defined npm scripts across canonical guides', () => {
    const badScripts: string[] = []
    const scriptPattern = /\bnpm run ([a-z0-9:-]+)(?:\s+-w\s+(@[a-z0-9/-]+))?/g

    for (const rel of canonicalDocs()) {
      if (rel === 'docs/decisions.md' || rel === 'docs/agent-system-plan.md') continue
      const text = readFileSync(join(ROOT, rel), 'utf8')
      for (const match of text.matchAll(scriptPattern)) {
        const script = match[1] ?? ''
        const workspace = match[2]
        const scripts =
          workspace === '@petepetrash/munari'
            ? reactPkg.scripts
            : workspace === '@munari/lab'
              ? labPkg.scripts
              : rootPkg.scripts
        if (!(script in scripts)) {
          badScripts.push(`${rel}: unknown script "${match[0]}"`)
        }
      }
    }

    expect(badScripts).toEqual([])
  })

  it('keeps the copyable agent prompt identical across README.md, llms.txt, and the lab masthead', () => {
    const extractTextBlock = (file: string, heading: string) => {
      const content = readFileSync(join(ROOT, file), 'utf8')
      const start = content.indexOf(heading)
      expect(start, `${file}: missing ${heading}`).toBeGreaterThanOrEqual(0)
      const match = content.slice(start).match(/```text\n([\s\S]*?)\n```/)
      expect(match?.[1], `${file}: missing \`\`\`text fence under ${heading}`).toBeTruthy()
      return match?.[1] ?? ''
    }

    const readmePrompt = extractTextBlock('README.md', '## Start with an AI agent')
    const llmsPrompt = extractTextBlock('llms.txt', '## Agent onboarding prompt')

    expect(AGENT_PROMPT.length).toBeGreaterThan(200)
    expect(readmePrompt).toBe(AGENT_PROMPT)
    expect(llmsPrompt).toBe(AGENT_PROMPT)
    expect(AGENT_PROMPT).toContain('Default to `@petepetrash/munari/gpu`')
    expect(AGENT_PROMPT).toContain('leave `@petepetrash/munari/advanced` for custom renderer integrations')
  })
})

describe('decision ledger index', () => {
  const ledger = readFileSync(join(ROOT, 'docs/decisions.md'), 'utf8')
  const areaFiles = readdirSync(join(ROOT, 'docs/decisions')).filter((name) => name.endsWith('.md'))
  const rows = [...ledger.matchAll(/^\| <a id="(\d+)"><\/a>(\S+) \|/gm)].map((match) => {
    const link = (match[2] ?? '').match(/^\[#(\d+)\]\(decisions\/([^#)]+)#(\d+)\)$/)
    return { id: Number(match[1]), label: match[2] ?? '', file: link?.[2] ?? null, linkNumbers: link ? [Number(link[1]), Number(link[3])] : [] }
  })

  it('lists every decision file in the area table', () => {
    const listed = [...ledger.matchAll(/^\| [^|]+ \| \[decisions\/([^\]]+\.md)\]\(decisions\/\1\) \|$/gm)].map((match) => match[1])
    expect([...listed].sort()).toEqual([...areaFiles].sort())
  })

  it('gives every number from 1 to the highest one row, and names the next free number', () => {
    const ids = rows.map((row) => row.id)
    const highest = Math.max(...ids)
    expect(ids.length).toBeGreaterThan(100)
    expect(ids).toEqual(Array.from({ length: highest }, (_, index) => index + 1))
    expect(ledger).toContain(`takes the next free number, #${highest + 1},`)
  })

  it('links each current rule to the file that holds its anchor', () => {
    const problems: string[] = []
    for (const row of rows) {
      if (row.file === null) {
        if (row.label !== `#${row.id}`) problems.push(`#${row.id}: row is neither a link nor a retired number`)
        continue
      }
      if (row.linkNumbers.some((n) => n !== row.id)) problems.push(`#${row.id}: links to ${row.label}`)
      const path = join(ROOT, 'docs/decisions', row.file)
      if (!existsSync(path)) problems.push(`#${row.id}: missing file ${row.file}`)
      else if (!readFileSync(path, 'utf8').includes(`<a id="${row.id}"></a>`)) problems.push(`#${row.id}: no anchor in ${row.file}`)
    }
    expect(problems).toEqual([])
  })

  it('indexes every anchored rule in an area file under that file', () => {
    const indexed = new Set(rows.filter((row) => row.file !== null).map((row) => `${row.file}#${row.id}`))
    const unindexed: string[] = []
    for (const name of areaFiles) {
      const text = readFileSync(join(ROOT, 'docs/decisions', name), 'utf8')
      for (const match of text.matchAll(/<a id="(\d+)"><\/a>/g)) {
        if (!indexed.has(`${name}#${match[1]}`)) unindexed.push(`${name}#${match[1]}`)
      }
    }
    expect(unindexed).toEqual([])
  })
})

describe('conformance suite table', () => {
  const readme = readFileSync(join(ROOT, 'tests/conformance/README.md'), 'utf8')

  it('lists each layer\'s suites exactly as the files on disk', () => {
    const layers = [...readme.matchAll(/^\| ([a-z]+) \| [^|]+ \| (`[^|]+) \|$/gm)]
    const layerDirectories = readdirSync(join(ROOT, 'tests/conformance'), { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name)
    expect(layers.map((match) => match[1]).sort()).toEqual(layerDirectories.sort())
    for (const [, layer, cell] of layers) {
      const listed = [...(cell ?? '').matchAll(/`([A-Za-z0-9]+)`/g)].map((match) => match[1]).sort()
      const onDisk = readdirSync(join(ROOT, 'tests/conformance', layer ?? ''))
        .filter((name) => name.endsWith('.test.ts'))
        .map((name) => name.slice(0, -'.test.ts'.length))
        .sort()
      expect(listed, layer).toEqual(onDisk)
    }
  })
})
