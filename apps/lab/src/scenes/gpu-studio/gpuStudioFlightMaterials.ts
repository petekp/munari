// Flight card materials — the two programs share the card's pose and bend.
// The grip stays centred and the paper uncrumpled. Flight's initial flex
// gain must reproduce the paper shader before the relief starts to rise.

import type { MaterialManifest } from '@petepetrash/munari/gpu'
import { flightCardAeroManifest } from '../flight/flightCard.material.gen'
import { flightCardManifest, type FlightCardUniforms } from './materials/flightCard.material.gen'

type CardInputs = FlightCardUniforms & { readonly relief: number }

const paper = flightCardManifest.customUniforms
const aero = flightCardAeroManifest.customUniforms
if (!paper || !aero) throw new Error('Both flight card materials need their uniform layouts')

export const pageInputs: CardInputs = { aeroDir: [0.6, -0.8], aeroReach: 170, aeroAmt: 0, gloss: 0, relief: 0 }

export const paperCard: MaterialManifest<CardInputs> = {
  ...flightCardManifest,
  customUniforms: { ...paper, initial: pageInputs },
}

export const embossedCard: MaterialManifest<CardInputs> = {
  ...flightCardAeroManifest,
  customUniforms: {
    initial: pageInputs,
    byteSize: aero.byteSize,
    pack({ aeroDir, aeroAmt, aeroReach, gloss, relief }, view, offset) {
      const t = Math.min(1, Math.max(0, relief))
      const embossing = t * t * (3 - 2 * t)
      const gain = aero.initial.aeroGrab[3] * (1 + 2 * embossing)
      aero.pack({
        aeroPack: [aeroDir[0], aeroDir[1], aeroAmt, aeroReach],
        aeroGrab: [0, 0, gloss, gain],
        wad: aero.initial.wad,
      }, view, offset)
    },
  },
}
