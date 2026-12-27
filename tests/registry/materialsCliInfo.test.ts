import { existsSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { SurfaceFrameUniforms } from '@petepetrash/munari-cli/author'
import { MANIFEST_VERSION } from '../../packages/react/src/gpu/manifestShape'
import { FRAME_UNIFORM_BYTES } from '../../packages/react/src/gpu/surfaceDrawState'
import { makeTempWorkspace, REGISTRY_DIR, ROOT, runCli } from './materialsCliWorkspace'

describe('munari info', { timeout: 15_000 }, () => {
  it('reports structured metadata from munari info --json', () => {
    const dir = makeTempWorkspace()
    symlinkSync(join(ROOT, 'node_modules'), join(dir, 'node_modules'), 'dir')

    const infoRes = runCli(dir, ['info', '--json', '--registry', REGISTRY_DIR])
    expect(infoRes.status).toBe(0)
    const info: {
      manifestVersion: number
      compilerAbi: string
      skillPath: string | null
      clock: { frameloopModes: string[]; stepGpuFrame: string; settleGpuFrames: string }
      frameUniforms: {
        byteSize: number
        fields: string[]
        fieldTypes: Record<string, string>
        structFields: Record<string, Record<string, string>>
      }
      bindGroups: { group0: string }
      catalog: {
        materials: { name: string; runtime: string }[]
        tools: { name: string; runtime: string }[]
      }
    } = JSON.parse(infoRes.stdout)
    expect(info.manifestVersion).toBe(MANIFEST_VERSION)
    expect(info.compilerAbi).toMatch(/^v2\.2-[0-9a-f]{16}$/)
    expect(info.frameUniforms.byteSize).toBe(FRAME_UNIFORM_BYTES)
    expect(info.bindGroups.group0).toContain(`${FRAME_UNIFORM_BYTES}B dynamic`)
    expect(info.frameUniforms.fields).toEqual(Object.keys(SurfaceFrameUniforms.propTypes))
    expect(info.frameUniforms.fieldTypes).toMatchObject({ mvp: 'mat4x4f', size: 'vec2f', panel: 'struct' })
    expect(info.frameUniforms.structFields.panel).toEqual({
      right: 'vec4f', up: 'vec4f', toward: 'vec4f', light: 'vec4f',
    })
    expect(info.clock.frameloopModes).toEqual(['demand', 'always', 'manual'])
    expect(info.skillPath).toBeTruthy()
    expect(info.skillPath !== null && existsSync(info.skillPath)).toBe(true)
    expect(info.catalog.materials.find((m) => m.name === 'lacquer-ltc')?.runtime).toBe('gpu')
    expect(info.catalog.tools.find((t) => t.name === 'finishes')?.runtime).toBe('shared')
  })
})
