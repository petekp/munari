// Softbox lookup data — restores the exact half-float bit patterns from three's tables.
// Each channel stores the horizontal difference of successive row differences.
// Uint16Array assignment restores the original 16-bit representation on wraparound.

export const SOFTBOX_TABLE_SIZE = 64

export function decodeSoftboxTableData(encoded: string) {
  const bytes = atob(encoded)
  let cursor = 0

  function readResidual(): number {
    let code = 0
    let shift = 0
    let byte: number
    do {
      byte = bytes.charCodeAt(cursor++)
      code |= (byte & 127) << shift
      shift += 7
    } while (byte & 128)
    return (code >>> 1) ^ -(code & 1)
  }

  function readTable(channels: number) {
    const size = SOFTBOX_TABLE_SIZE
    const data = new Uint16Array(size * size * channels)
    for (let channel = 0; channel < channels; channel++) {
      for (let y = 0; y < size; y++) {
        let difference = 0
        for (let x = 0; x < size; x++) {
          const index = (y * size + x) * channels + channel
          difference += readResidual()
          const above = y === 0 ? 0 : (data[index - size * channels] ?? 0)
          data[index] = above + difference
        }
      }
    }
    return data
  }

  const matrix = readTable(4)
  const fresnel = readTable(2)
  if (cursor !== bytes.length) throw new Error('Unexpected length for the softbox lookup tables')
  return { matrix, fresnel }
}
