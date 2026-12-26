import { describe, expect, it } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { lintSnippetAt, repoRoot } from './lintSnippet'

interface ListedFile {
  readonly count: number
  readonly reason: string
}

// SAFETY: baseline.json is committed beside the rule and maps a path to its count and reason.
const baseline = JSON.parse(readFileSync(join(repoRoot, 'tools/oxlint/press-owner/baseline.json'), 'utf8')) as Record<string, ListedFile>

function followedByHand(source: readonly string[], file = 'apps/lab/src/scenes/sample/Sample.tsx'): string[] {
  return lintSnippetAt(file, source.join('\n'))
    .filter((diagnostic) => diagnostic.code === 'press-owner(no-hand-followed-press)')
    .map((diagnostic) => diagnostic.message)
}

describe('press-owner plugin', () => {
  it.each([
    ['a window listener for the release', ["window.addEventListener('pointerup', end, true)"]],
    ['a mouse release', ["window.addEventListener('mouseup', end)"]],
    ['a release prop', ['export const Handle = () => <div onPointerUp={end} />']],
    ['a mouse release prop in the capture phase', ['export const Handle = () => <div onMouseUpCapture={end} />']],
    ['a release prop in an object', ['export const props = { onPointerUp: end }']],
    ['a drag that ends at the lost capture', ["target.addEventListener('pointermove', move)", "target.addEventListener('lostpointercapture', end)"]],
    ['a drag that moves while it holds the pointer', ['export const Handle = () => <div onPointerDown={(event) => event.currentTarget.setPointerCapture(event.pointerId)} onPointerMove={move} />']],
  ])('rejects %s', (_name, source) => {
    expect(followedByHand(source)).toHaveLength(1)
  })

  it.each([
    ['a press followed with followPress', ['export const Handle = () => <div onPointerDown={(event) => followPress(event.nativeEvent, { move, end })} />']],
    ['a pointer held with no move handler', ['element.setPointerCapture(id)']],
    ['a hover', ["window.addEventListener('pointermove', hover)"]],
    ['a type that names a release prop', ['export interface Props { onPointerUp: () => void }']],
  ])('accepts %s', (_name, source) => {
    expect(followedByHand(source)).toEqual([])
  })

  it('leaves the library and the unit tests alone', () => {
    const source = ["window.addEventListener('pointerup', end)"]
    expect(followedByHand(source, 'packages/core/src/pointer/sample.ts')).toEqual([])
    expect(followedByHand(source, 'apps/lab/src/scenes/sample/sample.test.ts')).toEqual([])
  })

  it('holds a listed file to exactly its count', () => {
    const [file, listed] = Object.entries(baseline).find(([, { count }]) => count > 1) ?? []
    if (file === undefined || listed === undefined) throw new Error('the list has no file with two uses')
    const uses = (count: number) => Array.from({ length: count }, () => "window.addEventListener('pointerup', end)")
    expect(followedByHand(uses(listed.count), file)).toEqual([])
    expect(followedByHand(uses(listed.count + 1), file)).toHaveLength(listed.count + 1)
    expect(followedByHand(uses(listed.count - 1), file)).toEqual([expect.stringContaining(`Lower its number to ${listed.count - 1}`)])
  })

  it('lists only files that exist', () => {
    expect(Object.keys(baseline).filter((file) => !existsSync(join(repoRoot, file)))).toEqual([])
  })
})
