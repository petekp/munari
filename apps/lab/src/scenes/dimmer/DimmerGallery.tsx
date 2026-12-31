// Gallery look — a wall of steel words lit by a lamp that slides on a rail.

import { DimmerLook, THUMB_PX, type LampState, type PanelLayout } from './DimmerLook'
import { ColorChoice, SceneButtons } from './DimmerControls'
import type { Room } from './dimmerRoom'
import { dimmerGalleryManifest, type DimmerGalleryUniforms } from './dimmerGallery.material.gen'
import './dimmerGallery.css'

/** In design px. The lamp stands three times as high as the tallest letters, so a shadow stays under half the way to it. */
const LAMP_HEIGHT = 46
const LAMP_RADIUS = 13

function uniformsFor({ scale, slider }: PanelLayout, { level, color, focus }: LampState): DimmerGalleryUniforms {
  const left = slider.left + THUMB_PX / 2
  const right = slider.left + slider.width - THUMB_PX / 2
  const middle = slider.top + slider.height / 2
  return {
    lamp: [left + level * (right - left), middle, LAMP_HEIGHT * scale, LAMP_RADIUS * scale],
    light: [...color, level],
    rail: [left, right, middle, focus],
    scale: [scale, 0, 0, 0],
  }
}

export function DimmerGallery({ room }: { room: Room }) {
  return (
    <DimmerLook room={room} name="gallery" manifest={dimmerGalleryManifest} uniformsFor={uniformsFor}>
      <h1 className="dimmer-gallery-title">Living room</h1>
      <SceneButtons className="dimmer-gallery-word" chosen={room.scene} onChoose={room.setScene} />
      <ColorChoice className="dimmer-gallery-color" chosen={room.color} onChoose={room.setColor} />
    </DimmerLook>
  )
}
