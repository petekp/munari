import { describe, expect, it } from 'vitest'
import { lintSnippetAt } from './lintSnippet'

const RULE = 'gpu-retire(no-direct-gpu-destroy)'
const codesAt = (file: string, source: string) =>
  lintSnippetAt(file, source).map((d) => d.code).filter((code) => code.startsWith('gpu-retire'))

describe('gpu-retire no-direct-gpu-destroy', () => {
  it('rejects direct destroy calls in packages/react/src/gpu/', () => {
    const source = [
      'export function free(buf: GPUBuffer, tex: GPUTexture | null, target: { fallbackTex: GPUTexture }) {',
      '  buf.destroy()',
      '  tex?.destroy()',
      '  target.fallbackTex.destroy()',
      '}',
    ].join('\n')
    expect(codesAt('packages/react/src/gpu/sample.ts', source)).toEqual([RULE, RULE, RULE])
  })

  it('accepts retireGpuResource in /gpu modules and raw destroy inside gpuRetire.ts', () => {
    const caller = [
      'import { retireGpuResource } from "./gpuRetire"',
      'export function free(device: GPUDevice, buf: GPUBuffer) { retireGpuResource(device, buf) }',
    ].join('\n')
    expect(codesAt('packages/react/src/gpu/sample.ts', caller)).toEqual([])

    const owner = 'export function free(resource: { destroy(): void }) { resource.destroy() }'
    expect(codesAt('packages/react/src/gpu/gpuRetire.ts', owner)).toEqual([])
  })

  it('allows only device.destroy() in webgpu.ts and ignores test files', () => {
    const webgpu = [
      'export function stop(device: GPUDevice, depthTex: GPUTexture) {',
      '  depthTex.destroy()',
      '  device.destroy()',
      '}',
    ].join('\n')
    expect(codesAt('packages/react/src/gpu/webgpu.ts', webgpu)).toEqual([RULE])

    const testFile = 'export function stop(buf: GPUBuffer) { buf.destroy() }'
    expect(codesAt('packages/react/src/gpu/sample.test.ts', testFile)).toEqual([])
  })
})
