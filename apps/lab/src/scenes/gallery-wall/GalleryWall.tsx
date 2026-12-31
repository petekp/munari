// Gallery wall — a smart home panel whose controls are steel words on a white
// wall, lit by a lamp that slides on a rail (?scene=gallery-wall). The demo's
// title is Gallery. scenes/gallery is an older study of photographs.
//
// Ownership: this file places the lamp and its rail for the material.
// DimmerPanel.tsx in scenes/dimmer draws the panel and the slider, and holds
// what this demo shares with the Console one.

import { DimmerPanel, THUMB_PX, type LampState, type PanelLayout } from '../dimmer/DimmerPanel'
import { ColorChoice, SceneButtons } from '../dimmer/DimmerControls'
import { useRoom } from '../dimmer/dimmerRoom'
import { galleryWallManifest, type GalleryWallUniforms } from './galleryWall.material.gen'
import './galleryWall.css'

/** In design px. The lamp stands three times as high as the tallest letters, so a shadow stays under half the way to it. */
const LAMP_HEIGHT = 46
const LAMP_RADIUS = 13

function uniformsFor({ scale, slider }: PanelLayout, { level, color, focus }: LampState): GalleryWallUniforms {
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

export function GalleryWallApp() {
  const room = useRoom()
  return (
    <DimmerPanel room={room} name="gallery-wall" manifest={galleryWallManifest} uniformsFor={uniformsFor}>
      <h1 className="gallery-wall-title">Living room</h1>
      <SceneButtons className="gallery-wall-word" chosen={room.scene} onChoose={room.setScene} />
      <ColorChoice className="gallery-wall-color" chosen={room.color} onChoose={room.setColor} />
    </DimmerPanel>
  )
}
