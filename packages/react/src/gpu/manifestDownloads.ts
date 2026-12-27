// Material downloads — the code and static textures one material needs beside
// its manifest.
//
// The law: they load together and one retry covers them all, so a material is
// never built from half of them. A download that fails is tried again until it
// arrives or the material is disposed, and `arrived` settles only then.
//
// Ownership: manifest.ts builds the pipelines and decides what `ready` waits for.

import { keepLoading, lazyModule } from '@munari/core'
import { loadPlaneNormals } from './planeAttributes'

/** Builds the `@group(1)` layout from what was downloaded. */
export type MakeGroup1Layout = () => GPUBindGroupLayout

export interface MaterialDownloadSpec {
  readonly name: string
  readonly needsBackdrop: boolean
  readonly readsPlane: boolean
  readonly loadGroup1Layout?: () => Promise<MakeGroup1Layout>
  readonly loadCode?: () => Promise<void>
}

export interface MaterialDownloads {
  readonly arrived: Promise<{ readonly makeLayout: MakeGroup1Layout | undefined }>
  /** Whether a download failed and has yet to arrive. */
  readonly unavailable: () => boolean
  readonly stop: () => void
}

/** Starts a material's downloads, or returns null when it needs none. */
export function startMaterialDownloads({ name, needsBackdrop, readsPlane, loadGroup1Layout, loadCode }: MaterialDownloadSpec): MaterialDownloads | null {
  if (!needsBackdrop && !readsPlane && !loadGroup1Layout && !loadCode) return null
  const code = lazyModule(
    () => Promise.all([
      loadGroup1Layout?.(),
      needsBackdrop && import('./backdropBlur'),
      readsPlane && loadPlaneNormals(),
      loadCode?.(),
    ]).then(([makeLayout]) => ({ makeLayout })),
    `code or a texture of the material "${name}" could not load, so Surfaces that use it keep the look they have.`,
  )
  let stop = () => {}
  const arrived = new Promise<{ readonly makeLayout: MakeGroup1Layout | undefined }>((resolve) => { stop = keepLoading(code, resolve) })
  return { arrived, unavailable: code.failed, stop }
}
