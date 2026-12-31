// Drag light options — what the page's address turns on, read once at load.
//
//   renderer=gpu | three | page   what draws the panel (page: no canvas at all)
//   light=on | off | alone        alone: a drag below the panel moves only the light
//   hold=<frames>                 draws the light with boxes that many frames old
//
// instruments/drag-light drives the page through these.

const query = new URLSearchParams(window.location.search)

function choice<const T extends string>(name: string, options: readonly [T, ...T[]]): T {
  const asked = query.get(name)
  return options.find((option) => option === asked) ?? options[0]
}

export const RENDERER = choice('renderer', ['gpu', 'three', 'page'])
export const LIGHT = choice('light', ['on', 'off', 'alone'])
export const HOLD_FRAMES = Math.max(0, Math.trunc(Number(query.get('hold')) || 0))
