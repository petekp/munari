// Console look — a dark metal panel whose fader opens a slot of light.

import { DimmerLook, THUMB_PX, type LampState, type PanelLayout, type Place } from './DimmerLook'
import { ColorChoice, SceneButtons } from './DimmerControls'
import { SCENES, type Room } from './dimmerRoom'
import { dimmerConsoleManifest, type DimmerConsoleUniforms } from './dimmerConsole.material.gen'
import './dimmerConsole.css'

/** In design px. Raised parts stay below the light, or they would hide it from everything beyond them. */
const KEY_HEIGHT = 14
const LENS_HEIGHT = 11
const CAP_HEIGHT = 12
const PRESS_TRAVEL = 0.7
const KEY_RADIUS = 9
const CAP_WIDTH = 74
const CAP_LENGTH = 40
const SLOT_HALF_WIDTH = 5

const boxOf = ({ left, top, width, height }: Place) => [left, top, width, height] as const

function uniformsFor({ scale, slider, raised }: PanelLayout, { level, color, focus, pressed }: LampState): DimmerConsoleUniforms {
  const middle = slider.left + slider.width / 2
  const top = slider.top + THUMB_PX / 2
  const bottom = slider.top + slider.height - THUMB_PX / 2
  const reach = bottom - level * (bottom - top)
  return {
    slot: [middle, bottom, top, SLOT_HALF_WIDTH * scale],
    light: [...color, Math.min(1, level * 1.6)],
    fader: [reach, scale, focus, 0],
    boxes: [
      ...raised.map(boxOf),
      [middle - (CAP_WIDTH * scale) / 2, reach - (CAP_LENGTH * scale) / 2, CAP_WIDTH * scale, CAP_LENGTH * scale],
    ],
    shapes: [
      ...raised.map((place, index) => {
        const isLens = index >= SCENES.length
        const height = (isLens ? LENS_HEIGHT : KEY_HEIGHT) * (1 - PRESS_TRAVEL * (pressed[index] ?? 0))
        const radius = isLens ? place.width / 2 : KEY_RADIUS * scale
        return [radius, height, isLens ? 1 : 0, 0] as const
      }),
      [6 * scale, CAP_HEIGHT, 0, 0],
    ],
  }
}

const SCALE_MARKS = Array.from({ length: 11 }, (_, index) => 10 - index)

export function DimmerConsole({ room }: { room: Room }) {
  return (
    <DimmerLook room={room} name="console" vertical manifest={dimmerConsoleManifest} uniformsFor={uniformsFor}>
      <h1 className="dimmer-console-title">Living room</h1>
      <SceneButtons className="dimmer-console-key" chosen={room.scene} onChoose={room.setScene} />
      <ol className="dimmer-console-scale" aria-hidden="true">
        {SCALE_MARKS.map((mark) => <li key={mark}>{mark}</li>)}
      </ol>
      <ColorChoice className="dimmer-console-lens" chosen={room.color} onChoose={room.setColor} />
    </DimmerLook>
  )
}
