import { describe, expect, it } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { lintSnippetAt, repoRoot } from './lintSnippet'

interface ListedFile {
  readonly count: number
  readonly reason: string
}

// SAFETY: baseline.json is committed beside the rule and maps a path to its count and reason.
const baseline = JSON.parse(readFileSync(join(repoRoot, 'tools/oxlint/shader-loops/baseline.json'), 'utf8')) as Record<string, ListedFile>

function loopsIn(source: string, file = 'packages/react/src/gpu/sample.ts'): string[] {
  return lintSnippetAt(file, source)
    .filter((diagnostic) => diagnostic.code === 'shader-loops(no-fragment-loop)')
    .map((diagnostic) => diagnostic.message)
}

const LOOP = 'for (var i = 0; i < 3; i++) { sum += f32(i); }'
const vertex = (body: string) => `@vertex fn vs() -> @builtin(position) vec4f { ${body} }\n`
const fragment = (body: string) => `@fragment fn fs(@location(0) uv: vec2f) -> @location(0) vec4f { ${body} }\n`
const compiled = (wgsl: string) => `export const manifest = { wgsl: ${JSON.stringify(wgsl)} }`
const written = (wgsl: string) => `export const CARD_WGSL = /* wgsl */ \`${wgsl}\``
const tsl = (importing: string, loop: string) => `${importing}\nexport const shade = () => ${loop}(3, ({ i }) => sum.addAssign(i))`

describe('shader-loops plugin', () => {
  it.each([
    ['a compiled material', compiled(fragment(LOOP)), 'apps/lab/src/scenes/sample/sample.material.gen.ts'],
    ['a compiled material in the registry', compiled(fragment(LOOP)), 'registry/materials/sample.material.gen.ts'],
    ['a function the fragment shader calls', compiled(`fn grain() -> f32 { ${LOOP} }\n` + fragment('return vec4f(grain());')), undefined],
    ['a function both stages call', compiled(`fn grain() -> f32 { ${LOOP} }\n` + vertex('grain();') + fragment('grain();')), undefined],
    ['WGSL written by hand', written(fragment(LOOP)), undefined],
    ['WGSL with a value put into it', written('${FRAME_WGSL}\n' + fragment(`if (a < \${FLOOR}) { discard; } ${LOOP}`)), undefined],
    ['a shared piece of WGSL that names no stage', written(`fn grain() -> f32 { ${LOOP} }`), undefined],
    ['a while loop', written(fragment('while (i < 3) { i++; }')), undefined],
    ['a bare loop', written(fragment('loop { if (i > 3) { break; } i++; }')), undefined],
    ['a three.js loop', tsl("import { Loop } from 'three/tsl'", 'Loop'), undefined],
    ['a three.js loop under another name', tsl("import { Loop as Repeat } from 'three/tsl'", 'Repeat'), undefined],
    ['a three.js loop from the namespace', tsl("import { TSL } from 'three/webgpu'", 'TSL.Loop'), undefined],
  ])('rejects a loop in %s, and says what to write instead', (_name, source, file) => {
    expect(loopsIn(source, file)).toEqual([expect.stringMatching(/platform\.md #66.*tgpu\.unroll/)])
  })

  it('reports each loop, with the function that holds it', () => {
    const found = loopsIn(compiled(`fn grain() -> f32 { ${LOOP} }\n` + fragment(LOOP + LOOP)))
    expect(found.map((message) => /loop in `(\w+)`/.exec(message)?.[1])).toEqual(['grain', 'fs', 'fs'])
  })

  it.each([
    ['a loop only the vertex shader runs', compiled(`fn bend() -> f32 { ${LOOP} }\n` + vertex('bend();' + LOOP) + fragment('return vec4f();'))],
    ['a loop in a compute shader', written(`@compute @workgroup_size(8, 8) fn bake() { ${LOOP} }`)],
    ['the word in a comment', written(fragment('// one step for each light\n return vec4f();'))],
    ['a loop in TypeScript', 'export function pack(cards: number[]) { for (const card of cards) { use(card) } while (more()) { next() } }'],
    ['a sentence about loops', "export const help = 'Write the steps for (each) card, not a loop {'"],
    ['steps that JavaScript writes out', "import { Fn } from 'three/tsl'\nexport const shade = Fn(() => { for (let i = 0; i < 3; i++) sum.addAssign(i) })"],
    ['a Loop from another module', tsl("import { Loop } from './audio'", 'Loop')],
  ])('accepts %s', (_name, source) => {
    expect(loopsIn(source)).toEqual([])
  })

  it('leaves the instruments and the unit tests alone', () => {
    const source = written(fragment(LOOP))
    expect(loopsIn(source, 'instruments/sample/shader.ts')).toEqual([])
    expect(loopsIn(source, 'packages/react/src/gpu/sample.test.ts')).toEqual([])
  })

  it('holds a listed file to exactly its count', () => {
    const [file, listed] = Object.entries(baseline).find(([, { count }]) => count > 1) ?? []
    if (file === undefined || listed === undefined) throw new Error('the list has no file with two loops')
    const loops = (count: number) => written(fragment(LOOP.repeat(count)))
    expect(loopsIn(loops(listed.count), file)).toEqual([])
    expect(loopsIn(loops(listed.count + 1), file)).toHaveLength(listed.count + 1)
    expect(loopsIn(loops(listed.count - 1), file)).toEqual([expect.stringContaining(`Lower its number to ${listed.count - 1}`)])
  })

  it('lists only files that exist', () => {
    expect(Object.keys(baseline).filter((file) => !existsSync(join(repoRoot, file)))).toEqual([])
  })
})
