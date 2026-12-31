// Pebbles look — glass pebbles that gather the light of a bead rolling past them.

import { linearColor } from './dimmerLamp'
import { DimmerLook, THUMB_PX, type LampState, type PanelLayout } from './DimmerLook'
import { ColorChoice, SceneButtons } from './DimmerControls'
import { COLORS, type Room } from './dimmerRoom'
import { dimmerPebblesManifest, type DimmerPebblesUniforms } from './dimmerPebbles.material.gen'
import './dimmerPebbles.css'

/** In design px. */
const PEBBLE_HEIGHT = 26
const SMALL_PEBBLE_HEIGHT = 17
const BEAD_RADIUS = 14
const PRESS_TRAVEL = 0.45
/** The groove's ends stand this far in from the slider's bottom left and top right. */
const GROOVE_INSET = 14

/** The glass of Read, Dine, Film and Rest, then of the four colors. */
const GLASS = ['#fff0c8', '#ffca94', '#9cc4ff', '#ffa9c2', ...COLORS.map((color) => color.hex)].map(linearColor)

function uniformsFor({ scale, slider, raised }: PanelLayout, { level, color, focus, pressed }: LampState): DimmerPebblesUniforms {
  const left = slider.left + THUMB_PX / 2
  const right = slider.left + slider.width - THUMB_PX / 2
  const low = slider.top + slider.height - GROOVE_INSET * scale
  const high = slider.top + GROOVE_INSET * scale
  const rise = level * level * (3 - 2 * level)
  return {
    bead: [left + level * (right - left), low + rise * (high - low), BEAD_RADIUS * scale, focus],
    light: [...color, level],
    groove: [left, low, right, high],
    scale: [scale, 0, 0, 0],
    pebbles: raised.map(({ left: x, top: y, width, height }) => [x + width / 2, y + height / 2, width / 2, height / 2] as const),
    tints: raised.map((_, index) => {
      const height = (index < 4 ? PEBBLE_HEIGHT : SMALL_PEBBLE_HEIGHT) * (1 - PRESS_TRAVEL * (pressed[index] ?? 0))
      return [...GLASS[index], height] as const
    }),
  }
}

export function DimmerPebbles({ room }: { room: Room }) {
  return (
    <DimmerLook room={room} name="pebbles" manifest={dimmerPebblesManifest} uniformsFor={uniformsFor}>
      <h1 className="dimmer-pebbles-title">Living room</h1>
      <SceneButtons className="dimmer-pebbles-pebble" chosen={room.scene} onChoose={room.setScene} />
      <ColorChoice className="dimmer-pebbles-color" chosen={room.color} onChoose={room.setColor} />
    </DimmerLook>
  )
}
