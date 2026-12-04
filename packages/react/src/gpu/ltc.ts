// WebGPU softbox tables — the matrix uses RGBA and the two Fresnel channels
// expand to RGBA16F with blue zero and alpha one for filterable sampling.

import type { ManifestStaticTextureData } from './manifest'

const HALF_ONE = 0x3c00

let decodedPair: Promise<readonly [ManifestStaticTextureData, ManifestStaticTextureData]> | null = null

export function loadLtcModules() {
  return Promise.all([
    import('../primitives/surface/softboxTableData'),
    import('../primitives/surface/ltc/ltc64Half'),
  ])
}

async function decodeLtcPair(): Promise<readonly [ManifestStaticTextureData, ManifestStaticTextureData]> {
  const [{ decodeSoftboxTableData, SOFTBOX_TABLE_SIZE: size }, { default: encoded }] = await loadLtcModules()
  const { matrix, fresnel } = decodeSoftboxTableData(encoded)
  const texels = size * size
  const table2 = new Uint16Array(texels * 4)
  for (let i = 0; i < texels; i++) {
    table2[i * 4] = fresnel[i * 2] ?? 0
    table2[i * 4 + 1] = fresnel[i * 2 + 1] ?? 0
    table2[i * 4 + 3] = HALF_ONE
  }

  const bytesPerRow = size * 4 * 2
  return [
    { width: size, height: size, format: 'rgba16float', data: matrix, bytesPerRow },
    { width: size, height: size, format: 'rgba16float', data: table2, bytesPerRow },
  ]
}

/** Lazily loads and decodes Heitz 2016 64x64 half-float LTC table `1` or `2`. */
export async function loadLtcTable(slot: 1 | 2): Promise<ManifestStaticTextureData> {
  if (!decodedPair) {
    decodedPair = decodeLtcPair().catch((err) => {
      decodedPair = null
      throw err
    })
  }
  const pair = await decodedPair
  return slot === 1 ? pair[0] : pair[1]
}
