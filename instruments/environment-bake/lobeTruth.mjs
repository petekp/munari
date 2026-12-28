// Lobe truth — the light a surface of one roughness reflects around one
// direction, sampled from a scene known in closed form.
//
// It is the average three's bake is built to hold (PMREMUtils.js
// ggxConvolution): half vectors spread as GGX with the viewer along the
// direction, and each light weighted by its cosine. The scene is two discs of
// one radiance on another, so no renderer takes part.
//
// A smooth lobe is narrow, so only an edge shows its width. Around the wide
// disc every level below roughness 0.21 could hold a lobe half as rough or half
// as rough again unseen. The small disc shows a quarter less (M5, 2026-12-28).

export const LOBE_SCENE = { inside: 1, outside: 0.2 }
/** Discs of light, each `radius` radians wide around its `axis`. */
export const WIDE_DISC = { axis: [0.36, 0.48, 0.8], radius: 0.5 }
export const SMALL_DISC = { axis: [-0.36, -0.48, -0.8], radius: 0.2 }

export const SMOOTH_ROUGHNESS = [0.11, 0.15, 0.21, 0.26, 0.305]
const ROUGH_ROUGHNESS = [0.35, 0.4, 0.5, 0.6, 0.7, 0.8, 1]
// three keeps the levels from here up on 16 px faces at every face size. A
// 32 px atlas has only its unblurred level below.
const SMALL_FACE_ROUGHNESS = 0.21
const ANGLES = 16
const AZIMUTHS = [0.4, 2.5, 4.6]
const SAMPLES = 16384

const cross = ([ax, ay, az], [bx, by, bz]) => [ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx]
const unit = (v) => v.map((value) => value / Math.hypot(...v))
const along = (a, x, b, y, c, z) => a.map((value, index) => value * x + b[index] * y + c[index] * z)

function frameAround(direction) {
  const tangent = unit(cross(Math.abs(direction[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0], direction))
  return [tangent, cross(direction, tangent)]
}

function readingsAround(axis, roughnesses, widest) {
  const [tangent, bitangent] = frameAround(axis)
  return roughnesses.flatMap((roughness) => AZIMUTHS.flatMap((azimuth) => Array.from({ length: ANGLES }, (_, index) => {
    const angle = (index / (ANGLES - 1)) * widest
    const direction = along(tangent, Math.sin(angle) * Math.cos(azimuth), bitangent, Math.sin(angle) * Math.sin(azimuth), axis, Math.cos(angle))
    return { direction, roughness }
  })))
}

/**
 * The directions and roughnesses the check reads in an atlas of `faceSize`: smooth ones from the small disc's middle
 * to three times its radius, rough ones from the wide disc's middle to a right angle from it.
 */
export function lobeReadings(faceSize) {
  const smooth = SMOOTH_ROUGHNESS.filter((roughness) => faceSize >= 256 || roughness >= SMALL_FACE_ROUGHNESS)
  return [
    ...readingsAround(SMALL_DISC.axis, smooth, 3 * SMALL_DISC.radius),
    ...readingsAround(WIDE_DISC.axis, ROUGH_ROUGHNESS, Math.PI / 2),
  ]
}

/** The light a GGX lobe of `roughness` around `direction` gathers from the scene. */
export function lobeLight(direction, roughness) {
  const [tangent, bitangent] = frameAround(direction)
  const alpha = roughness * roughness
  const discs = [WIDE_DISC, SMALL_DISC].map(({ axis, radius }) => ({ axis, edge: Math.cos(radius) }))
  let light = 0
  let weight = 0
  for (let sample = 0; sample < SAMPLES; sample++) {
    const u = (sample + 0.5) / SAMPLES
    const phi = 2 * Math.PI * ((sample * 0.6180339887498949) % 1)
    const cosine2 = (1 - u) / (1 + (alpha * alpha - 1) * u)
    const lit = 2 * cosine2 - 1
    if (lit <= 0) continue
    const side = 2 * Math.sqrt(cosine2 * (1 - cosine2))
    const [x, y, z] = along(tangent, side * Math.cos(phi), bitangent, side * Math.sin(phi), direction, lit)
    const inside = discs.some(({ axis, edge }) => x * axis[0] + y * axis[1] + z * axis[2] > edge)
    light += lit * (inside ? LOBE_SCENE.inside : LOBE_SCENE.outside)
    weight += lit
  }
  return light / weight
}
