// Dimmer controls — the scene buttons and the color choice, as plain HTML. Each
// look styles them by its own class names.

import { memo, useId, type CSSProperties, type ReactNode } from 'react'
import { COLORS, SCENES, type Room, type RoomScene } from './dimmerRoom'

interface SceneButtonsProps {
  readonly className: string
  readonly chosen: Room['scene']
  readonly onChoose: Room['setScene']
  readonly children?: (scene: RoomScene) => ReactNode
}

export const SceneButtons = memo(function SceneButtons({ className, chosen, onChoose, children }: SceneButtonsProps) {
  return SCENES.map((scene) => (
    <button
      key={scene.id}
      type="button"
      data-raised
      className={`${className} ${className}-${scene.id}`}
      aria-pressed={chosen === scene.id}
      onClick={() => onChoose(scene)}
    >
      {children ? children(scene) : scene.name}
    </button>
  ))
})

interface ColorChoiceProps {
  readonly className: string
  readonly chosen: Room['color']
  readonly onChoose: Room['setColor']
}

/** Radios in a form of their own, because radios that share a name outside one keep their card on the page. */
export const ColorChoice = memo(function ColorChoice({ className, chosen, onChoose }: ColorChoiceProps) {
  const name = useId()
  return (
    <form className={`${className}s`} role="radiogroup" aria-label="Light color" onSubmit={(event) => event.preventDefault()}>
      {COLORS.map((color) => {
        const style: CSSProperties & { '--swatch': string } = { '--swatch': color.hex }
        const isChosen = chosen === color.id
        return (
          <label key={color.id} data-raised data-checked={isChosen || undefined} className={`${className} ${className}-${color.id}`} style={style}>
            <input type="radio" name={name} value={color.id} checked={isChosen} onChange={() => onChoose(color.id)} />
            <span>{color.name}</span>
          </label>
        )
      })}
    </form>
  )
})
