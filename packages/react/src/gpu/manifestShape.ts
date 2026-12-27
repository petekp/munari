// Material Manifest shape — what `munari compile` writes and the runtime
// reads, and the version the two must share.
//
// The law: a manifest from another version is refused, and its Surface stays
// on the page. Its shader would read the frame at the wrong places and draw
// something wrong without any error.
//
// Ownership: `packages/cli` writes these objects, and `manifest.ts` builds
// materials from them.

import type { StaticTexturePayload } from './webgpu'

export type ManifestStaticTextureData = StaticTexturePayload

export type ManifestAddressMode = 'clamp-to-edge' | 'repeat' | 'mirror-repeat'
export type ManifestVertexFormat = 'float32' | 'float32x2' | 'float32x3' | 'float32x4'
export type ManifestCullMode = 'none' | 'front' | 'back'

export interface ManifestStaticTexture {
  readonly name: string
  readonly cacheKey: string
  readonly textureBinding: number
  readonly samplerBinding?: number
  readonly filter?: 'linear' | 'nearest'
  readonly addressMode?: ManifestAddressMode
  readonly load: () => Promise<ManifestStaticTextureData> | ManifestStaticTextureData
}

// Raised when the runtime fills the frame, or the backdrop, another way than a
// compiled shader reads it. 3: the camera stands apart from the canvas's center
// (decisions.md #151), so a shader that takes it to be there reflects from the
// wrong place. 4: the backdrop holds linear light (decisions.md #80), so a
// shader that decodes it from sRGB draws glass too dark.
export const MANIFEST_VERSION = 4

export interface ManifestAttribute {
  readonly name: string
  readonly location: number
  readonly format: ManifestVertexFormat
  readonly stride: number
  /** 'plane' when the Surface fills the attribute with its plane's directions; otherwise the scene sets it. */
  readonly source?: 'plane'
}

export interface ManifestUniformSpec<TValues> {
  readonly byteSize: number
  readonly initial: TValues
  readonly pack: (values: TValues, view: DataView, byteOffset: number) => void
}

export interface MaterialManifest<TValues = Record<string, never>> {
  /** The layout of the frame the shader reads. A manifest from another version is refused. */
  readonly version: typeof MANIFEST_VERSION
  readonly sourceHash?: string
  readonly name: string
  readonly wgsl: string
  readonly vertexEntry?: string
  readonly fragmentEntry?: string
  readonly sampleViewFormat: 'rgba8unorm' | 'rgba8unorm-srgb'
  readonly attributes: readonly ManifestAttribute[]
  readonly customUniforms: ManifestUniformSpec<TValues> | null
  readonly staticTextures?: readonly ManifestStaticTexture[]
  readonly cullMode: ManifestCullMode
  readonly depthWrite: boolean
  readonly depthTest: boolean
  readonly needsBackdrop?: boolean
  readonly animated?: boolean
  readonly deformsVertices?: boolean
  /**
   * Whether the shader reads `keyPos`, which moves when the page scrolls the
   * canvas. `munari compile` records it. When absent it counts as true, so the
   * canvas redraws on such a scroll.
   */
  readonly readsKeyLightPosition?: boolean
  /**
   * Whether the shader reads the key light's place, size or color. `munari compile` records it. When
   * absent it counts as true, so the canvas redraws whenever a
   * `createSurfaceLight()` light changes.
   */
  readonly readsKeyLight?: boolean
  /**
   * Whether the shader reads `cameraPos`, which moves when the page scrolls.
   * `munari compile` records it. When absent it counts as true, so the canvas
   * redraws on such a scroll.
   */
  readonly readsCameraPosition?: boolean
  /** Values for the fragment stage's WGSL `override` constants. Manifests that differ only here build a pipeline each. */
  readonly constants?: Readonly<Record<string, number>>
}

/** Why a manifest cannot run here, or null when it can. */
export function versionFault({ version }: Pick<MaterialManifest, 'version'>): string | null {
  if (version === MANIFEST_VERSION) return null
  return `compiled for another version of Munari (manifest version ${String(version)}, this one reads ${MANIFEST_VERSION}), so its Surface stays on the page. Run \`munari compile\` on its *.material.ts again.`
}
