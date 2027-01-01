// Plume gate tuning state — what the page shows for each tuning value: the
// material's uniforms, the published clock and draft, and the computed type
// styles of every text layer.

// Tuning keys that must reach the material's uniform of the same name in
// the values Plume publishes on `window.__plumePool`.
export const uniformKeys = [
  'particleSize', 'sizeVariation', 'particleGrowth',
  'particleOpacity', 'particleSoftness', 'lifetimeVariation',
  'rise', 'spread', 'depth', 'turbulence', 'billow',
  'shading', 'depthFog', 'turbulenceSpeed',
  'draftStrength', 'tint', 'sparkAmount',
]

export function readTuningState(page) {
  return page.evaluate((uniformKeys) => {
    const cloud = window.__plumeCloud()
    const values = cloud.values
    const style = (selector) => {
      const node = document.querySelector(selector)
      const css = getComputedStyle(node)
      const box = node.getBoundingClientRect()
      return {
        family: css.fontFamily, size: Number.parseFloat(css.fontSize), weight: Number(css.fontWeight),
        leading: Number.parseFloat(css.lineHeight), spacing: Number.parseFloat(css.letterSpacing),
        align: css.textAlign, color: css.color, ink: css.getPropertyValue('--plume-ink').trim(),
        width: box.width, height: box.height, isLetterSheet: node.matches('.plume-letters'),
      }
    }
    const page = getComputedStyle(document.querySelector('.plume-page'))
    return {
      uniforms: Object.fromEntries(uniformKeys.map((key) => [key, values[key]?.value])),
      duration: values.duration.value,
      stagger: values.stagger.value,
      wind: values.draft.value.toArray(),
      particleColor: values.smoke.value.getHexString(),
      sparkColor: values.ember.value.getHexString(),
      geometry: cloud.pool.pageMeshes[0].geometry.uuid,
      ids: [...document.querySelectorAll('.plume-mirror [data-plume-unit]')]
        .map((word) => word.dataset.plumeUnit),
      styles: ['textarea.plume-input', '.plume-mirror', '.plume-capture, .plume-letters', '.plume-measure'].map(style),
      width: document.querySelector('.plume-work').getBoundingClientRect().width,
      background: page.backgroundColor,
      ghostOpacity: Number(page.getPropertyValue('--plume-ghost-opacity')),
      ghostBlur: Number.parseFloat(page.getPropertyValue('--plume-ghost-blur')),
      time: values.time.value,
    }
  }, uniformKeys)
}
