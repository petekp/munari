import { requestGpuFrame } from '@petepetrash/munari/gpu'
import { patchError } from './lightResponse.ts'
import { readLayout } from './pixels.mjs'

export async function checkPhoneScrollLight(session) {
  const list = document.getElementById('studio-scroll')
  const canvas = list.querySelector(':scope > div > canvas')
  if (!canvas) throw Error('The scrolling panel must contain the material canvas')
  if (list.scrollHeight - list.clientHeight < 64) throw Error('The list is too short for the scroll check')
  const anchor = canvas.style.transform
  const freshDraw = () => readLayout(session, () => requestGpuFrame(session.id))
  const sample = image => {
    const metal = image.rows.find(row => row.id === 'take-4')
    if (!metal?.scene) throw Error('The blue aluminum Courtyard row must be fully visible')
    return metal
  }
  let previous = sample(await freshDraw())
  const stops = []
  for (const top of [64, 0]) {
    const natural = await readLayout(session, () => { list.scrollTop = top })
    const reference = await freshDraw()
    const repeat = await freshDraw()
    const images = [natural, reference, repeat]
    if (images.some(image => image.top !== top) || canvas.style.transform !== anchor) throw Error('The list moved during a lighting sample')
    const [observed, fresh, held] = images.map(sample)
    const geometry = ['x', 'y', 'w', 'h']
    if (geometry.some(k => observed[k] !== fresh[k] || held[k] !== fresh[k])) throw Error('The Courtyard row moved during a lighting sample')
    const error = patchError(observed.patch, fresh.patch)
    const response = patchError(previous.patch, fresh.patch)
    const noise = patchError(held.patch, fresh.patch)
    if (error === null || response === null || noise === null) throw Error('The Courtyard material could not be sampled')
    stops.push({ top, error, response, noise })
    previous = fresh
  }
  return stops
}
