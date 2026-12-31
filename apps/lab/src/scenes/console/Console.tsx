// Console — a smart home panel of dark metal, lit by its own brightness fader
// (?scene=console).
//
// Ownership: this file places the fader's light and the raised parts for the
// material. DimmerPanel.tsx in scenes/dimmer draws the panel and the slider, and
// holds what this demo shares with the Gallery one.

import { DimmerPanel, THUMB_PX, type LampState, type PanelLayout, type Place } from '../dimmer/DimmerPanel'
import { ColorChoice, SceneButtons } from '../dimmer/DimmerControls'
import { SCENES, useRoom } from '../dimmer/dimmerRoom'
import { consoleManifest, type ConsoleUniforms } from './console.material.gen'
import './console.css'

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

function uniformsFor({ scale, slider, raised }: PanelLayout, { level, color, focus, pressed }: LampState): ConsoleUniforms {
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

export function ConsoleApp() {
  const room = useRoom()
  return (
    <DimmerPanel room={room} name="console" vertical manifest={consoleManifest} uniformsFor={uniformsFor}>
      <h1 className="console-title">Living room</h1>
      <SceneButtons className="console-key" chosen={room.scene} onChoose={room.setScene} />
      <ol className="console-scale" aria-hidden="true">
        {SCALE_MARKS.map((mark) => <li key={mark}>{mark}</li>)}
      </ol>
      <ColorChoice className="console-lens" chosen={room.color} onChoose={room.setColor} />
    </DimmerPanel>
  )
}
