// PNG pixels — decode Chrome's screenshots without a dependency. Handles 8-bit RGB and RGBA, non-interlaced, which is
// what Chrome's screenshot writes.

import { inflateSync } from 'node:zlib'

const SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])

function paeth(a, b, c) {
  const p = a + b - c
  const pa = Math.abs(p - a)
  const pb = Math.abs(p - b)
  const pc = Math.abs(p - c)
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c
}

function predictor(filter, a, b, c) {
  if (filter === 1) return a
  if (filter === 2) return b
  if (filter === 3) return (a + b) >> 1
  if (filter === 4) return paeth(a, b, c)
  return 0
}

/** RGBA pixels of a PNG, or of its first `rows` rows. */
export function decodePng(buffer, { rows = Infinity } = {}) {
  if (!buffer.subarray(0, 8).equals(SIGNATURE)) throw new Error('not a PNG')
  let offset = 8
  let width = 0
  let height = 0
  let channels = 0
  const data = []
  while (offset < buffer.length) {
    const length = buffer.readUInt32BE(offset)
    const type = buffer.toString('latin1', offset + 4, offset + 8)
    const body = buffer.subarray(offset + 8, offset + 8 + length)
    if (type === 'IHDR') {
      width = body.readUInt32BE(0)
      height = body.readUInt32BE(4)
      const depth = body[8]
      const color = body[9]
      if (depth !== 8 || body[12] !== 0 || (color !== 2 && color !== 6)) throw new Error(`unsupported PNG: depth ${depth} color ${color}`)
      channels = color === 6 ? 4 : 3
    } else if (type === 'IDAT') data.push(body)
    else if (type === 'IEND') break
    offset += 12 + length
  }
  const raw = inflateSync(Buffer.concat(data))
  const stride = width * channels
  height = Math.min(height, rows)
  const out = new Uint8Array(width * height * 4)
  let previous = new Uint8Array(stride)
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)]
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1))
    const current = new Uint8Array(stride)
    for (let x = 0; x < stride; x++) {
      const a = x >= channels ? current[x - channels] : 0
      const b = previous[x]
      const c = x >= channels ? previous[x - channels] : 0
      current[x] = (line[x] + predictor(filter, a, b, c)) & 255
    }
    for (let x = 0; x < width; x++) {
      out[(y * width + x) * 4] = current[x * channels]
      out[(y * width + x) * 4 + 1] = current[x * channels + 1]
      out[(y * width + x) * 4 + 2] = current[x * channels + 2]
      out[(y * width + x) * 4 + 3] = channels === 4 ? current[x * channels + 3] : 255
    }
    previous = current
  }
  return { width, height, data: out }
}

/** The RGBA of one pixel of a decoded image. A place outside the image throws, because its missing values would pass a comparison. */
export function pixelAt({ data, width, height }, x, y) {
  if (!(x >= 0 && x < width && y >= 0 && y < height)) throw new Error(`pixel ${x},${y} lies outside the ${width}x${height} image`)
  const start = (y * width + x) * 4
  return [...data.subarray(start, start + 4)]
}
