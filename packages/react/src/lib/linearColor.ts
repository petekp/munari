// Linear color — an sRGB hex as the linear light a shader adds and shades in.
//
// The law: a light's color converts here on both renderers, so equal strings
// give equal light. THREE.Color.set keeps its old value for `#rrggbbaa` and
// takes CSS names, which /gpu does not.
//
// Ownership: the light rigs, the /gpu finish uniforms and the edge light
// convert here. They load on demand, so this module imports nothing.

/** Linear light for `#rgb`, `#rrggbb` or `#rrggbbaa`, alpha dropped; white for null or anything else. */
export function hexToLinearRgb(hex: string | null): readonly [number, number, number] {
  if (!hex) return [1, 1, 1]
  const raw = hex.startsWith('#') ? hex.slice(1).trim() : hex.trim()
  if (!/^([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(raw)) return [1, 1, 1]
  const hex6 =
    raw.length === 3 ? raw.replace(/(.)/g, '$1$1') : raw.length === 8 ? raw.slice(0, 6) : raw
  const num = Number.parseInt(hex6, 16)
  const eotf = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
  return [eotf(((num >> 16) & 255) / 255), eotf(((num >> 8) & 255) / 255), eotf((num & 255) / 255)]
}
