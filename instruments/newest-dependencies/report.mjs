// The report — one open issue for the newer releases that fail Munari's
// checks. A scheduled run attaches its checks to main's newest commit, so it
// stays green and reports here. A failure is posted once: while the releases
// an issue already names for a check are still among the newest, that check's
// failure is the same one.
//
// The result comes from the job that ran the new releases' code, and anyone
// can open an issue on a public repository. So only names, versions and check
// names of the expected shape are posted, and only the workflow's own issues
// and comments are read.
import { execFileSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'

export const TITLE = 'Newer dependency releases fail Munari checks'

// gate:consumer is the new install. The three browser checks draw with the
// installed packages.
export const CHECKS = ['gate:consumer', 'gate:input-regions', 'gate:capture-engines', 'probe:api-regressions']

const NAME = /^(@[a-z0-9-]+\/)?[a-z0-9.-]+$/
const VERSION = /^\d+\.\d+\.\d+$/
const BOT = /^(app\/)?github-actions$/

const spec = (release) => `${release.name}@${release.to}`

export function validated(failures) {
  for (const { check, releases } of failures) {
    const known = check === 'npm install' || CHECKS.includes(check)
    const shaped = releases.every((r) => NAME.test(r.name) && VERSION.test(r.from) && VERSION.test(r.to))
    if (!known || !shaped) throw new Error('the result is not a list of failed checks and releases')
  }
  return failures
}

const marker = ({ check, releases }) => `<!-- newest-dependencies [${check}] ${releases.map(spec).join(' ')} -->`

export function reportText(failures, runUrl) {
  return [
    'A newer release fails a check that passes on the versions package-lock.json holds.',
    ...failures.flatMap(({ check, releases }) => [
      '',
      `\`${check}\` failed with these releases together:`,
      '',
      ...releases.map((r) => `- \`${r.name}\`: ${r.from} in the lockfile, ${r.to} newest`),
    ]),
    '',
    `Run: ${runUrl}`,
    '',
    ...failures.map(marker),
  ].join('\n')
}

function alreadyPosted({ check, releases }, text) {
  const current = new Set(releases.map(spec))
  return [...text.matchAll(/<!-- newest-dependencies \[([^\]]+)\] (.+?) -->/g)].some(
    ([, posted, specs]) => posted === check && specs.split(' ').every((s) => current.has(s)),
  )
}

export function action(failures, issues, runUrl) {
  const ours = issues.filter((issue) => issue.title === TITLE && BOT.test(issue.author.login))
  const text = ours.flatMap((issue) => [issue.body, ...issue.comments.filter((c) => BOT.test(c.author.login)).map((c) => c.body)]).join('\n')
  const fresh = failures.filter((failure) => !alreadyPosted(failure, text))
  if (!fresh.length) return null
  const body = reportText(fresh, runUrl)
  const open = ours.find((issue) => issue.state === 'OPEN')
  return open ? { kind: 'comment', number: open.number, body } : { kind: 'create', title: TITLE, body }
}

function main() {
  const dryRun = process.argv.includes('--dry-run')
  const failures = validated(JSON.parse(process.env.NEWEST_RESULT))
  const gh = (args) => execFileSync('gh', args, { encoding: 'utf8' })
  // A dry run asks GitHub nothing, so it prints the text of a first report.
  const issues = dryRun ? [] : JSON.parse(gh(['issue', 'list', '--state', 'all', '--limit', '50', '--search', `"${TITLE}" in:title`, '--json', 'number,state,title,author,body,comments']))
  const next = action(failures, issues, process.env.RUN_URL)
  if (!next) return console.log('already reported')
  if (dryRun) return console.log(JSON.stringify(next, null, 2))
  if (next.kind === 'create') console.log(gh(['issue', 'create', '--title', next.title, '--body', next.body]))
  else console.log(gh(['issue', 'comment', String(next.number), '--body', next.body]))
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main()
