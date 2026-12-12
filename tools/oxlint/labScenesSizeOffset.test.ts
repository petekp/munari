import { describe, expect, it } from 'vitest'
import { lintSnippetAt } from './lintSnippet'

const RULE = 'lab-scenes(no-r3f-size-offset)'
const SCENE = 'apps/lab/src/scenes/sample/Sample.tsx'

const codes = (source: string, file = SCENE) =>
  lintSnippetAt(file, source)
    .map((d) => d.code)
    .filter((c) => c === RULE)

const wrap = (body: string) => `import { useThree } from '@react-three/fiber'
export function useSample(state: { size: { left: number; top: number; width: number } }) {
  ${body}
}`

describe('lab-scenes no-r3f-size-offset', () => {
  const rejected = [
    'const size = useThree((s) => s.size)\n  return size.left',
    'const size = useThree((s) => s.size)\n  return size?.top',
    'const size = useThree((s) => s.size)\n  return size["left"]',
    'const { size } = useThree()\n  return size.top',
    'const { size: canvas } = useThree()\n  return canvas.left',
    'return useThree((s) => s.size.left)',
    'return useThree().size.top',
    'return state.size.left',
    'const size = useThree((s) => s.size)\n  const { left, top } = size\n  return left + top',
    'const { left } = state.size\n  return left',
  ]

  it.each(rejected)('reports %s', (body) => {
    expect(codes(wrap(body)).length).toBeGreaterThan(0)
  })

  it('reports the deliberate fault of placing a camera from size.left', () => {
    const source = wrap('const size = useThree((s) => s.size)\n  return 10 - size.left - size.width / 2')
    expect(codes(source)).toEqual([RULE])
  })

  const accepted = [
    'const size = useThree((s) => s.size)\n  return size.width',
    'const { size } = useThree()\n  return size.height',
    'const rect = { left: 1, top: 2 }\n  return rect.left',
    'const view = { left: 0 }\n  return view.left',
    'const box = document.body.getBoundingClientRect()\n  return box.top',
    'const camera = useThree((s) => s.camera)\n  return camera.left',
  ]

  it.each(accepted)('accepts %s', (body) => {
    expect(codes(wrap(body))).toEqual([])
  })

  it('checks scenes and registry, and leaves other folders alone', () => {
    const source = wrap('return state.size.left')
    expect(codes(source, 'apps/lab/src/scenes/a/A.tsx')).toEqual([RULE])
    expect(codes(source, 'registry/sample/sample.tsx')).toEqual([RULE])
    expect(codes(source, 'apps/lab/src/App.tsx')).toEqual([])
    expect(codes(source, 'packages/react/src/sample.tsx')).toEqual([])
  })
})
