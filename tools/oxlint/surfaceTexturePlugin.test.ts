import { describe, expect, it } from 'vitest'
import { lintSnippetAt } from './lintSnippet'

const RULE = 'surface-texture(no-store-read)'

const source = (body: string, prelude = '') =>
  [
    "import * as THREE from 'three'",
    "import { texture, textureLoad, textureSize, uv, ivec2 } from 'three/tsl'",
    "import { useSurfaceNodes, useSurfaceTexture, useSurfaceTextureOf, type SurfaceHandle, type SurfaceNodes } from '@petepetrash/munari'",
    prelude,
    'export function useSample(handle: SurfaceHandle, other: THREE.Texture, surfaceArg: SurfaceNodes) {',
    '  const surface = useSurfaceNodes()',
    '  const capture = useSurfaceTexture()',
    '  const arriving = useSurfaceTextureOf(handle)',
    `  return [${body}, surface, capture, arriving, other, surfaceArg, texture, textureLoad, textureSize, uv, ivec2]`,
    '}',
  ].join('\n')

const ruleCodes = (file: string, code: string) => lintSnippetAt(file, code).map((d) => d.code).filter((c) => c === RULE)

describe('surface-texture no-store-read', () => {
  const rejected = [
    'texture(surface.map.value, uv())',
    'texture(capture, uv())',
    'texture(arriving, uv())',
    'texture(useSurfaceTexture(), uv())',
    'texture(surfaceArg.map.value, uv())',
    '(() => { const store = surface.map.value; return texture(store, uv()) })()',
    '(() => { const { map } = surface; return map.size() })()',
    '(() => { const { map } = useSurfaceNodes(); return map.load(ivec2(0, 0)) })()',
    'textureLoad(capture, ivec2(0, 0))',
    'textureLoad(surface.map, ivec2(0, 0))',
    'textureSize(surface.map)',
    'surface.map.size()',
    'surfaceArg.map.load(ivec2(0, 0))',
    'texture(capture as THREE.Texture, uv())',
    'texture(surface.map?.value, uv())',
    'texture(capture ?? other, uv())',
    'texture(other || capture, uv())',
    'surface.map?.size()',
  ]

  it.each(rejected)('rejects a read that skips the box transform: %s', (body) => {
    expect(ruleCodes('apps/lab/src/sample.tsx', source(body))).toEqual([RULE])
  })

  it('rejects the read through a namespace import of three/tsl and the TSL export of three/webgpu', () => {
    const viaNamespace = source('TSLNS.texture(capture, uv())', "import * as TSLNS from 'three/tsl'")
    const viaWebgpu = source('TSL.texture(capture, uv())', "import { TSL } from 'three/webgpu'")
    expect(ruleCodes('apps/lab/src/sample.tsx', viaNamespace)).toEqual([RULE])
    expect(ruleCodes('apps/lab/src/sample.tsx', viaWebgpu)).toEqual([RULE])
  })

  it('accepts samples through the map node and reads of other textures', () => {
    const accepted = [
      'surface.map.sample(uv())',
      'texture(surface.map, uv())',
      'texture(capture)',
      'texture(capture).sample(uv())',
      'texture(other, uv())',
      'textureSize(texture(other))',
      'surface.size',
      'texture(surface.map.value)',
    ]
    const block = [...accepted, 'texture(capture, uv())'].join(', ')
    expect(ruleCodes('apps/lab/src/sample.tsx', source(block))).toEqual([RULE])
  })

  it('leaves a texture() that is not from three/tsl alone', () => {
    const local = [
      "import { uv } from 'three/tsl'",
      "import { useSurfaceTexture } from '@petepetrash/munari'",
      'const texture = (a: unknown, b: unknown) => [a, b]',
      'export function useSample() { return texture(useSurfaceTexture(), uv()) }',
    ].join('\n')
    expect(ruleCodes('apps/lab/src/sample.tsx', local)).toEqual([])
  })

  it('checks packages, registry and instruments', () => {
    for (const file of ['packages/react/src/sample.tsx', 'registry/sample/sample.tsx', 'instruments/sample/sample.tsx']) {
      expect(ruleCodes(file, source('texture(capture, uv())'))).toEqual([RULE])
    }
  })
})
