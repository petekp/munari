// finish-corners faults — the deliberate faults probe:finish-corners must fail
// on, named by FINISH_CORNERS_FAULT, and how faultRun.mjs judges them.
//
// Each puts back one of the two draws PR #653 removed, where a card's own
// shadow counted as card in its rounded corners. Both run the two shadow
// cases alone, and the case a fault does not name must pass.

const env = { FINISH_CORNERS_ONLY: '^shadow-' }
const shadowLeft = /^corner shadow is \d+ levels from the page, over the \d+ allowed/
const atBothScales = (name) => [`${name} dpr1`, `${name} dpr2`]

export const faultGate = {
  script: 'instruments/finish-corners/run.mjs',
  faults: {
    'finish-lights-shadow': {
      about: "lets a finish's corner mask, and the pad beside it, count the card's shadow as card",
      env: { ...env, FINISH_CORNERS_FAULT: 'finish-lights-shadow' },
      cases: atBothScales('shadow-finish'),
      fails: shadowLeft,
      passes: atBothScales('shadow-geometry'),
    },
    'geometry-keeps-shadow': {
      about: 'lets a card on its own geometry, which draws no shadow around itself, keep the shadow inside its corners',
      env: { ...env, FINISH_CORNERS_FAULT: 'geometry-keeps-shadow' },
      cases: atBothScales('shadow-geometry'),
      fails: shadowLeft,
      passes: atBothScales('shadow-finish'),
    },
  },
}

/** The fault FINISH_CORNERS_FAULT asks this run to serve, or null. */
export function servedFault() {
  const name = process.env.FINISH_CORNERS_FAULT || null
  if (name !== null && !Object.hasOwn(faultGate.faults, name)) {
    throw new Error(`FINISH_CORNERS_FAULT=${name} is not one of ${Object.keys(faultGate.faults).join(', ')}`)
  }
  return name
}
