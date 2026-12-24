import { describe, expect, it } from 'vitest'
import { largestInstallable } from './install.mjs'
import { newerReleases } from './plan.mjs'
import { action, TITLE, validated } from './report.mjs'

const plan = (served: boolean) => newerReleases({
  ranges: { pkg: '^3.1.0', same: '^1.0.0' },
  locked: (name: string) => (name === 'pkg' ? '3.1.0' : '1.0.0'),
  versionsIn: (name: string) => (name === 'pkg' ? ['3.1.0', '3.10.0', '3.2.0'] : ['1.0.0']),
  served: async () => served,
})
const release = { name: 'pkg', from: '3.1.0', to: '3.10.0' }
const failure = { check: 'gate:consumer', releases: [release] }
const author = { login: 'app/github-actions' }

describe('newest dependencies', () => {
  it('takes the highest newer version, and none that the registry does not serve yet', async () => {
    expect(await plan(true)).toEqual([release])
    expect(await plan(false)).toEqual([])
  })

  it('keeps releases that only install together, and leaves out one that never does', () => {
    const [react, dom, broken] = ['react', 'react-dom', 'broken'].map((name) => ({ name, from: '19.0.0', to: '20.0.0' }))
    if (!react || !dom || !broken) throw new Error('three releases')
    const install = (wanted: (typeof react)[]) =>
      wanted.includes(broken) || wanted.includes(react) !== wanted.includes(dom) ? 'refused' : 'installed'
    expect(largestInstallable([react, dom], install)).toEqual({ accepted: [react, dom], refused: [] })
    expect(largestInstallable([react, broken, dom], install)).toEqual({ accepted: [react, dom], refused: [broken] })
  })

  it('posts a failure once, and a new one into the open issue', () => {
    const first = action([failure], [], 'run-1')
    expect(first?.kind).toBe('create')
    const issue = { number: 7, state: 'OPEN', title: TITLE, author, body: first?.body ?? '', comments: [] }
    const another = { name: 'other', from: '1.0.0', to: '1.0.1' }
    expect(action([failure], [issue], 'run-2')).toBeNull()
    expect(action([{ ...failure, releases: [release, another] }], [{ ...issue, state: 'CLOSED' }], 'run-2')).toBeNull()
    expect(action([{ ...failure, releases: [{ ...release, to: '3.11.0' }] }], [issue], 'run-3')).toMatchObject({ kind: 'comment', number: 7 })
  })

  it('reads no issue that someone else opened, and posts nothing misshapen', () => {
    const body = action([failure], [], 'run-1')?.body ?? ''
    const theirs = { number: 8, state: 'OPEN', title: TITLE, author: { login: 'someone' }, body, comments: [] }
    expect(action([failure], [theirs], 'run-2')?.kind).toBe('create')
    expect(() => validated([{ ...failure, releases: [{ ...release, name: '@Someone please' }] }])).toThrow('not a list of failed checks')
  })
})
