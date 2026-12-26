// Manifest vertex layout — the vertex buffers a Material Manifest's pipeline
// reads, in the order the draw binds them.
//
// The law: the plane feeds locations 0 and 1 (position, uv) and each extra
// location from the attribute a scene set as slot `location - 2`
// (packages/cli/src/author.ts), or that the plane fills itself when the
// attribute's `source` is 'plane' (planeNormals.ts). The pipeline's buffers follow location
// order, whatever order `attributes` lists them in, because the draw binds
// position, uv, then `extraAttributes` in that order. Until 2026-12-20 the
// pipeline followed the list's order, so a hand-written manifest listing
// uv before position read the plane's positions as its uv. A list the
// plane cannot feed, such as two attributes at one location or uv in
// another format, names its fault, and the material rejects
// (`material-unavailable`) without compiling (decisions.md #137).
//
// Ownership: `./manifest`, `./dynamicTextures` and `./surfaceShadowApart`
// compile manifests through this layout; `./webgpuDraws` binds buffers in its order.

import type { ManifestAttribute, MaterialManifest } from './manifest'
import type { ExtraAttribute } from './surfacePlane'

/** The plane's own attributes, which feed locations 0 and 1 (packages/cli/src/author.ts). */
const PLANE_ATTRIBUTES: readonly ManifestAttribute[] = [
  { name: 'position', location: 0, format: 'float32x3', stride: 12 },
  { name: 'uv', location: 1, format: 'float32x2', stride: 8 },
]

/**
 * A manifest's vertex buffers in the order the draw binds them: position, uv,
 * then each extra location in ascending order, which `extraAttributes` lists.
 * `fault` names what makes the attributes undrawable; the buffers are then empty.
 */
export interface ManifestVertexLayout {
  readonly buffers: readonly GPUVertexBufferLayout[]
  readonly extraAttributes: readonly ExtraAttribute[]
  readonly fault: string | null
}

const vertexLayouts = new WeakMap<readonly ManifestAttribute[], ManifestVertexLayout>()

function attributeFault(attributes: readonly ManifestAttribute[]): string | null {
  const seen = new Set<number>()
  for (const attr of attributes) {
    if (!Number.isInteger(attr.location) || attr.location < 0) return `attribute "${attr.name}" has location ${attr.location}`
    if (seen.has(attr.location)) return `two attributes share location ${attr.location}`
    seen.add(attr.location)
    if (attr.source === 'plane' && (attr.format !== 'float32x4' || attr.stride !== 16)) {
      return `attribute "${attr.name}" holds the plane's directions, float32x4 with stride 16, not ${attr.format} with stride ${attr.stride}`
    }
    const plane = PLANE_ATTRIBUTES[attr.location]
    if (plane && (attr.format !== plane.format || attr.stride !== plane.stride)) {
      return `location ${attr.location} is the plane's ${plane.name}, ${plane.format} with stride ${plane.stride}, not ${attr.format} with stride ${attr.stride}`
    }
  }
  return null
}

/** Names a manifest's attributes by location, so two lists in different orders name one layout. */
export function attributesKey(attributes: readonly ManifestAttribute[]): string {
  return [...attributes].sort((a, b) => a.location - b.location).map((a) => `${a.location}:${a.format}:${a.stride}${a.source ? `:${a.source}` : ''}`).join(',')
}

/** Lays out a manifest's vertex buffers, once per `attributes` array. */
export function manifestVertexLayout(manifest: Pick<MaterialManifest<never>, 'attributes'>): ManifestVertexLayout {
  const known = vertexLayouts.get(manifest.attributes)
  if (known) return known
  const fault = attributeFault(manifest.attributes)
  const extras = fault ? [] : manifest.attributes.filter((attr) => attr.location >= PLANE_ATTRIBUTES.length).sort((a, b) => a.location - b.location)
  const layout: ManifestVertexLayout = {
    buffers: fault ? [] : [...PLANE_ATTRIBUTES, ...extras].map((attr) => ({
      arrayStride: attr.stride,
      attributes: [{ shaderLocation: attr.location, offset: 0, format: attr.format }],
    })),
    extraAttributes: extras.map(({ location, stride, source }) => (source ? { location, stride, source } : { location, stride })),
    fault,
  }
  vertexLayouts.set(manifest.attributes, layout)
  return layout
}
