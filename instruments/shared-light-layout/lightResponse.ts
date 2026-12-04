interface Body {
  id: string
  scene: boolean
  x: number
  y: number
  w: number
  h: number
  patch: number[][]
}
interface Stop {
  images: { rows: Body[] }[]
}

export function patchError(a: number[][], b: number[][]) {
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
function responseToLight(rows: (Body | undefined)[]) {
  const [a, b, c, repeat] = rows
  if (!a?.scene || !b?.scene || !c?.scene || !repeat?.scene) return null
  const coordinates = ['x', 'y', 'w', 'h'] as const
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
