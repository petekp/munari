interface MaterialPatch {
  id: string
  x: number
  y: number
  w: number
  h: number
  patch: number[][]
}
interface Body extends MaterialPatch {
  scene: boolean
}
interface Stop {
  images: { rows: Body[] }[]
}

const coordinates = ['x', 'y', 'w', 'h'] as const

export function sampleBodyPatch(box: Pick<Body, 'x' | 'y' | 'w'>, pixel: (x: number, y: number) => number[]) {
  const patch: number[][] = []
  for (const offset of [4, 6, 8]) {
    for (let i = 1; i <= 12; i++) patch.push(pixel(box.x + box.w * i / 14, box.y + offset))
  }
  return patch
}

function patchError(a: number[][], b: number[][]) {
  if (a.length !== b.length || !a.length) return null
  let total = 0
  for (let i = 0; i < a.length; i++) {
    const first = a[i],
      second = b[i]
    if (
      !first ||
      !second ||
      first.length !== 4 ||
      second.length !== 4 ||
      (first[3] ?? 0) < 200 ||
      (second[3] ?? 0) < 200
    )
      return null
    for (let c = 0; c < 3; c++) total += Math.abs((first[c] ?? 0) - (second[c] ?? 0))
  }
  return total / (a.length * 3)
}

export function compareScrollPatches(previous: MaterialPatch | undefined, natural: MaterialPatch, fresh: MaterialPatch, repeat: MaterialPatch) {
  if (previous && previous.id !== fresh.id) throw Error(`The ${fresh.id} reference received a previous sample for ${previous.id}`)
  const matches = (row: MaterialPatch) => row.id === fresh.id && coordinates.every(key => row[key] === fresh[key])
  if (!matches(natural) || !matches(repeat)) throw Error(`Material ${fresh.id} moved during the reference draw`)
  const error = patchError(natural.patch, fresh.patch)
  const noise = patchError(repeat.patch, fresh.patch)
  if (error === null || noise === null) throw Error(`Cannot compare the material patch for ${fresh.id}`)
  const referenceChange = previous ? patchError(previous.patch, fresh.patch) : null
  return { id: fresh.id, error, noise, referenceChange }
}

function responseToLight(rows: (Body | undefined)[]) {
  const [a, b, c, repeat] = rows
  if (!a?.scene || !b?.scene || !c?.scene || !repeat?.scene) return null
  const aligned = [b, c, repeat].every((row) => coordinates.every((key) => Math.abs(row[key] - a[key]) < 1))
  if (!aligned) return null
  const ab = patchError(a.patch, b.patch)
  const ac = patchError(a.patch, c.patch)
  const bc = patchError(b.patch, c.patch)
  const noise = patchError(a.patch, repeat.patch)
  if (ab === null || ac === null || bc === null || noise === null) return null
  return { signal: Math.max(ab, ac, bc), noise }
}

export function scoreStops(stops: Stop[], expected: string[]) {
  const samples: Record<string, { signal: number; noise: number }[]> = Object.fromEntries(
    expected.map((name) => [name, []]),
  )
  for (const { images } of stops) {
    if (images.length !== 4) throw Error('Expected three light positions and a repeat')
    const maps = images.map((image) => new Map(image.rows.map((row) => [row.id, row])))
    for (const id of expected) {
      const response = responseToLight(maps.map((map) => map.get(id)))
      if (response) samples[id]?.push(response)
    }
  }
  const misses = [],
    uncovered = [],
    passed = []
  for (const [name, windows] of Object.entries(samples)) {
    if (!windows.length) uncovered.push(name)
    else if (windows.some((w) => w.signal - w.noise >= 1)) passed.push(name)
    else misses.push(name)
  }
  return { passed, misses, uncovered, samples }
}
