// Canonical documentation link, release-tag, and npm-script integrity check.
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { AGENT_PROMPT } from '../apps/lab/src/components/agentPrompt'
import { GUIDE_URL, INSTALL_SNIPPET } from '../apps/lab/src/components/sceneCatalog'
import { typecheckGuideExamples } from './guideExamples'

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
const reactPkg: { version: string; scripts: Record<string, string>; peerDependencies: Record<string, string> } = JSON.parse(
  readFileSync(join(ROOT, 'packages/react/package.json'), 'utf8'),
)
const labPkg: { scripts: Record<string, string> } = JSON.parse(
  readFileSync(join(ROOT, 'apps/lab/package.json'), 'utf8'),
)

function stripFencedCode(markdown: string): string {
  return markdown.replace(/```[\s\S]*?```/g, '')
}

function canonicalDocs(): string[] {
  const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '-z', '--', '*.md', 'llms.txt'], { cwd: ROOT, encoding: 'utf8' })
  return files.split('\0').filter(file => file && existsSync(join(ROOT, file)))
}

// GitHub's heading ids: lowercased, punctuation dropped, spaces to hyphens,
// and a repeated heading numbered from -1.
function anchorsOf(path: string): Set<string> {
  const text = readFileSync(path, 'utf8')
  const anchors = new Set<string>()
  const seen = new Map<string, number>()
  for (const match of stripFencedCode(text).matchAll(/^#{1,6} (.+)$/gm)) {
    const base = (match[1] ?? '').trim().toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, '').replace(/\s/g, '-')
    const count = seen.get(base) ?? 0
    seen.set(base, count + 1)
    anchors.add(count === 0 ? base : `${base}-${count}`)
  }
  for (const match of text.matchAll(/<a (?:id|name)="([^"]+)"/g)) anchors.add(match[1] ?? '')
  return anchors
}

function checkAnchor(rel: string, targetPath: string, rawTarget: string): string[] {
  const fragment = rawTarget.split('#')[1]
  if (!fragment || !targetPath.endsWith('.md') || !existsSync(targetPath)) return []
  return anchorsOf(targetPath).has(decodeURIComponent(fragment)) ? [] : [`${rel}: no heading or anchor #${fragment} in ${rawTarget}`]
}

function checkBlobTarget(rel: string, rawTarget: string): string[] {
  const errors: string[] = []
  const rest = rawTarget.slice(BLOB_PREFIX.length).split('#')[0] ?? ''
  const slash = rest.indexOf('/')
  const ref = slash >= 0 ? rest.slice(0, slash) : rest
  const repoPath = slash >= 0 ? rest.slice(slash + 1) : ''
  const isReleaseOrMain = ref === `v${reactPkg.version}` || ref === 'main'
  if (!isReleaseOrMain) {
    errors.push(`${rel}: expected a relative path, tag v${reactPkg.version} or main, got ${rawTarget}`)
  }
  if (repoPath && !existsSync(join(ROOT, repoPath))) {
    errors.push(`${rel}: missing blob target ${repoPath} in ${rawTarget}`)
  } else if (repoPath && ref === 'main') {
    errors.push(...checkAnchor(rel, join(ROOT, repoPath), rawTarget))
  }
  return errors
}

function checkDocLink(rel: string, full: string, rawTarget: string): string[] {
  if (rawTarget.startsWith('#')) return checkAnchor(rel, full, rawTarget)
  if (!rawTarget || rawTarget.startsWith('mailto:')) return []
  if (rawTarget.startsWith(BLOB_PREFIX)) return checkBlobTarget(rel, rawTarget)
  if (/^https?:\/\//.test(rawTarget)) return []
  const pathOnly = rawTarget.split('#')[0] ?? ''
  if (!pathOnly) return []

  if (rel === 'README.md' || rel === 'llms.txt') {
    return STAGED_PACKAGE_FILES.has(pathOnly)
      ? []
      : [`${rel}: unstaged relative link ${rawTarget} (use a v${reactPkg.version} or main GitHub blob URL)`]
  }
  const target = resolve(dirname(full), pathOnly)
  return existsSync(target)
    ? checkAnchor(rel, target, rawTarget)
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

  it('routes contributors and reviewers to the same product standard', () => {
    const product = join(ROOT, 'docs/product.md')
    const pages = ['AGENTS.md', 'docs/README.md', 'docs/agent-workflow.md', 'docs/development.md']
    for (const file of pages) {
      const links = stripFencedCode(readFileSync(join(ROOT, file), 'utf8')).matchAll(/\]\(([^)#]+)(?:#[^)]*)?\)/g)
      const targets = Array.from(links, m => resolve(ROOT, dirname(file), m[1] ?? ''))
      expect(targets, file).toContain(product)
    }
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
      if (rel === 'docs/decisions.md') continue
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

    const readme = readFileSync(join(ROOT, 'README.md'), 'utf8')
    const install = readme.split('## Install\n')[1]?.match(/```sh\n([^\n]+)\n```/)?.[1]
    expect(install).toBe('npm install @petepetrash/munari')
    expect(INSTALL_SNIPPET).toBe(install)
    expect(GUIDE_URL.startsWith(BLOB_PREFIX)).toBe(true)
    expect(checkBlobTarget('lab setup', GUIDE_URL)).toEqual([])
    expect(readmePrompt).toBe(AGENT_PROMPT)
    expect(llmsPrompt).toBe(AGENT_PROMPT)
    expect(AGENT_PROMPT).toContain('Default to `@petepetrash/munari/gpu`')
    expect(AGENT_PROMPT).toContain('leave `@petepetrash/munari/advanced` for custom renderer integrations')
  })

  it('lists compatible Three.js peers in the install commands and agent prompt', () => {
    const readme = readFileSync(join(ROOT, 'README.md'), 'utf8')
    const commands = [...readme.matchAll(/^npm install (.+)$/gm)].flatMap(m => m[1]?.split(/\s+/) ?? [])
    for (const name of ['three', '@types/three', '@react-three/fiber']) {
      const spec = `${name}@${reactPkg.peerDependencies[name]}`
      expect(commands.filter(arg => arg.startsWith(`${name}@`))).toEqual([spec])
      expect(AGENT_PROMPT).toContain(`\`${spec}\``)
    }
  })
})

type LintRules = Record<string, string | [string, ...object[]]>

describe("the rule table in AGENTS.md", () => {
  it('names only enforcers that exist and run', () => {
    const section = readFileSync(join(ROOT, 'AGENTS.md'), 'utf8').split('## Rules and what enforces them\n')[1]?.split('\n## ')[0] ?? ''
    const { rules, overrides }: { rules: LintRules; overrides: { rules?: LintRules }[] } = JSON.parse(readFileSync(join(ROOT, '.oxlintrc.json'), 'utf8'))
    const lintRules = new Set([rules, ...overrides.map((override) => override.rules ?? {})].flatMap((set) => Object.keys(set).filter((name) => [set[name]].flat()[0] === 'error')))
    const rows = [...section.matchAll(/^\| (?!Rule |---)(.+) \| (.+) \|$/gm)].map((match) => ({ rule: match[1] ?? '', enforcer: match[2] ?? '' }))
    const exists = (name: string) => existsSync(join(ROOT, name)) || name in rootPkg.scripts || lintRules.has(name)
    const missing = rows.filter(({ enforcer }) => enforcer !== 'Review' && !exists(enforcer.match(/^`([^`]+)`$/)?.[1] ?? ''))
    expect(rows.length).toBeGreaterThan(10)
    expect(missing).toEqual([])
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

describe('rule citations', () => {
  it('resolves citations to the stated decision or platform file', () => {
    const references = new Map<string, Set<string>>()
    for (const family of ['decisions', 'platform']) {
      const all = new Set<string>()
      const area = join(ROOT, 'docs', family)
      for (const name of readdirSync(area).filter(file => file.endsWith('.md'))) {
        const text = readFileSync(join(area, name), 'utf8')
        const numbers = new Set(Array.from(text.matchAll(/<a id="(?:item-)?(\d+)"><\/a>/g), m => m[1] ?? ''))
        references.set(`${family}/${name}`, numbers)
        for (const number of numbers) all.add(number)
      }
      references.set(`${family}.md`, all)
    }
    const sources = execFileSync('git', [
      'grep', '--untracked', '-lzE', '(decisions|platform)(/[a-z-]+)?\\.md',
      '--', '*.ts', '*.tsx', '*.mjs', '*.css', '*.md', 'llms.txt',
    ], { cwd: ROOT, encoding: 'utf8' }).split('\0').filter(Boolean)
    const missing: string[] = []
    const citation = /\b((?:decisions|platform)(?:\/[a-z-]+)?\.md)`?,?\s*(#(?:item-)?\d+(?:(?:,| and| or)\s*#\d+)*)/g
    let cited = 0
    for (const file of sources) {
      for (const [, document = '', numbers = ''] of readFileSync(join(ROOT, file), 'utf8').matchAll(citation)) {
        for (const [, number = ''] of numbers.matchAll(/#(?:item-)?(\d+)/g)) {
          cited += 1
          if (!references.get(document)?.has(number)) missing.push(`${file}: ${document} has no #${number}`)
        }
      }
    }
    expect(cited).toBeGreaterThan(500)
    expect(missing).toEqual([])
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

describe('browser check index', () => {
  it('gives each check folder one line that names all of its scripts', () => {
    const index = readFileSync(join(ROOT, 'instruments/probes.md'), 'utf8')
    const listed = [...index.matchAll(/^- \[([^\]]+)\]\(.*$/gm)].map(([line, folder]) => ({
      folder,
      scripts: [...line.matchAll(/`((?:gate|probe):[^`]+)`/g)].map((match) => match[1]).sort(),
    }))
    const checks = Object.entries(rootPkg.scripts).filter(([name]) => /^(?:gate|probe):/.test(name))
    const onDisk = readdirSync(join(ROOT, 'instruments'), { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && readdirSync(join(ROOT, 'instruments', entry.name)).some((name) => name !== 'out'))
      .map(({ name: folder }) => ({
        folder,
        scripts: checks.filter(([, command]) => command.includes(`instruments/${folder}/`)).map(([name]) => name).sort(),
      }))
      .sort((a, b) => (a.folder < b.folder ? -1 : 1))
    expect(listed).toEqual(onDisk)
  })
})

// ── guide examples ─────────────────────────────────────────────────────────

const GUIDES_WITH_EXAMPLES = canonicalDocs().filter(guide =>
  !/(?:^CHANGELOG|^docs\/(?:changelog-|decisions\/|platform\/)|^instruments\/)/.test(guide),
)

describe('guide examples', () => {
  it('typechecks TypeScript examples and the site’s copyable code against the public entries', () => {
    expect(typecheckGuideExamples(ROOT, GUIDES_WITH_EXAMPLES)).toEqual([])
  }, 120_000)

  it('teaches no status shape, phase name or frame step the library removed', () => {
    const removed: readonly [RegExp, string][] = [
      [/reason\?\.code/, 'status.reason is a code string'],
      [/Math\.min\(delta/, 'useCanvasFrame steps by the canvas frame step (decisions.md #114)'],
      [/clamps? `?delta/, 'useCanvasFrame steps by the canvas frame step (decisions.md #114)'],
      [/'entering'|'scene' \| 'none'/, 'CrossingPhase is page, lifting, gl, landing; a /gpu frame presentation is page or scene'],
      [/getGpuViewport/, 'the helper is getCanvasViewport'],
    ]
    const found: string[] = []
    for (const guide of GUIDES_WITH_EXAMPLES) {
      const lines = readFileSync(join(ROOT, guide), 'utf8').split('\n')
      lines.forEach((text, index) => {
        for (const [pattern, why] of removed) if (pattern.test(text)) found.push(`${guide}:${index + 1}: ${why}`)
      })
    }
    expect(found).toEqual([])
  })
})
