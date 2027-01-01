// Dimmer lamp — the brightness and color the scene shows, which can trail the
// ones the controls hold.
//
// The law: a slider under a finger moves the lamp at once. A button moves the
// controls at once and lets the lamp glide after them, so a preset reads as a
// light turning up instead of a cut.
//
// Ownership: dimmerRoom.ts owns the controls' values. DimmerPanel.tsx reads the
// lamp in each frame.

export type LinearColor = readonly [number, number, number]

/** Time for a glide to cover 63 % of its way. A preset settles in about half a second. */
const LEVEL_TAU_MS = 130
const COLOR_TAU_MS = 110
const LEVEL_SETTLED = 0.0005
const COLOR_SETTLED = 0.002

export interface Lamp {
  /** 0 to 1. */
  readonly level: number
  readonly color: LinearColor
  /** Move at once, as a finger does. */
  follow(level: number): void
  glideTo(level: number, color: LinearColor): void
  /** Advances the glide. True while it has further to go. */
  step(dtMs: number): boolean
}

/** An sRGB hex color as linear light. */
export function linearColor(hex: string): LinearColor {
  const channel = (at: number) => {
    const encoded = Number.parseInt(hex.slice(at, at + 2), 16) / 255
    return encoded <= 0.04045 ? encoded / 12.92 : ((encoded + 0.055) / 1.055) ** 2.4
  }
  return [channel(1), channel(3), channel(5)]
}

/** A lamp that is off and glides to the first level, so the panel opens by lighting up. */
export function createLamp(level: number, color: LinearColor): Lamp {
  let shownLevel = 0
  let shownColor = color
  let targetLevel = level
  let targetColor = color
  return {
    get level() { return shownLevel },
    get color() { return shownColor },
    follow(next) {
      shownLevel = next
      targetLevel = next
    },
    glideTo(next, nextColor) {
      targetLevel = next
      targetColor = nextColor
    },
    step(dtMs) {
      const levelGap = targetLevel - shownLevel
      const colorGap = Math.max(...targetColor.map((channel, i) => Math.abs(channel - shownColor[i])))
      if (Math.abs(levelGap) < LEVEL_SETTLED && colorGap < COLOR_SETTLED) {
        shownLevel = targetLevel
        shownColor = targetColor
        return false
      }
      shownLevel += levelGap * (1 - Math.exp(-dtMs / LEVEL_TAU_MS))
      const colorStep = 1 - Math.exp(-dtMs / COLOR_TAU_MS)
      const [r, g, b] = shownColor
      shownColor = [
        r + (targetColor[0] - r) * colorStep,
        g + (targetColor[1] - g) * colorStep,
        b + (targetColor[2] - b) * colorStep,
      ]
      return true
    },
  }
}
