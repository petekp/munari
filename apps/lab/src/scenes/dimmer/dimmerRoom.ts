// Dimmer room — the lamp's colors, the scenes a room is set to, and the values
// the controls hold. All three looks share them, so only the design differs.

import { useCallback, useState } from 'react'

export const COLORS = [
  { id: 'daylight', name: 'Daylight', hex: '#fff0dc' },
  { id: 'candle', name: 'Candle', hex: '#ff8f2e' },
  { id: 'rose', name: 'Rose', hex: '#ff4470' },
  { id: 'sky', name: 'Sky', hex: '#3f8cff' },
] as const

export type ColorId = (typeof COLORS)[number]['id']

export const SCENES = [
  { id: 'read', name: 'Read', level: 88, color: 'daylight' },
  { id: 'dine', name: 'Dine', level: 54, color: 'candle' },
  { id: 'film', name: 'Film', level: 24, color: 'sky' },
  { id: 'rest', name: 'Rest', level: 9, color: 'rose' },
] as const

export type RoomScene = (typeof SCENES)[number]

export interface Room {
  /** 0 to 100. */
  readonly level: number
  readonly color: ColorId
  /** The scene the room is set to. Null once a hand has changed its level or color. */
  readonly scene: RoomScene['id'] | null
  readonly setLevel: (level: number) => void
  readonly setColor: (color: ColorId) => void
  readonly setScene: (scene: RoomScene) => void
}

export function colorHex(id: ColorId): string {
  const color = COLORS.find((entry) => entry.id === id)
  if (!color) throw new Error(`The dimmer has no color "${id}"`)
  return color.hex
}

export function useRoom(): Room {
  const [level, setLevelOnly] = useState<number>(SCENES[1].level)
  const [color, setColorOnly] = useState<ColorId>(SCENES[1].color)
  const [scene, setSceneOnly] = useState<Room['scene']>(SCENES[1].id)
  const setLevel = useCallback((next: number) => {
    setLevelOnly(next)
    setSceneOnly(null)
  }, [])
  const setColor = useCallback((next: ColorId) => {
    setColorOnly(next)
    setSceneOnly(null)
  }, [])
  const setScene = useCallback((next: RoomScene) => {
    setLevelOnly(next.level)
    setColorOnly(next.color)
    setSceneOnly(next.id)
  }, [])
  return { level, color, scene, setLevel, setColor, setScene }
}
