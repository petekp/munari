// Light handle — the fixed button that drags the studio's key light over the
// material-finishes pages, or steps it with the arrow keys.
//
// Ownership: materialFinishesTuning owns the light and where it stands; this
// module owns the button that moves it.

import { useEffect, useRef, type KeyboardEvent, type PointerEvent } from 'react'
import { keyDelta, keyLight, moveKeyLight, studio, windowSize } from './materialFinishesTuning'

export function MaterialFinishesLightHandle({ onGrab }: { readonly onGrab?: () => void }) {
  const ref = useRef<HTMLButtonElement>(null)

  useEffect(
    () =>
      keyLight.subscribe(({ x, y }) => {
        const handle = ref.current
        if (!handle || x === null || y === null) return
        handle.style.left = `${x}px`
        handle.style.top = `${y}px`
      }),
    [],
  )

  const onPointerDown = (event: PointerEvent<HTMLButtonElement>) => {
    if (event.button !== 0) return
    event.currentTarget.setPointerCapture(event.pointerId)
    onGrab?.()
  }
  const onPointerMove = (event: PointerEvent<HTMLButtonElement>) => {
    if (!event.currentTarget.hasPointerCapture(event.pointerId)) return
    const { width, height } = windowSize()
    moveKeyLight(event.clientX / width, event.clientY / height)
  }
  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    const delta = keyDelta(event.key)
    if (!delta) return
    event.preventDefault()
    moveKeyLight(studio.keyX + delta[0], studio.keyY + delta[1])
  }

  return (
    <button
      ref={ref}
      type="button"
      className="mf-light-handle"
      style={{ left: `${studio.keyX * 100}%`, top: `${studio.keyY * 100}%` }}
      aria-label="Studio light. Drag or use the arrow keys to move it over the cards."
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onKeyDown={onKeyDown}
    >
      <span className="mf-light-dot" aria-hidden />
    </button>
  )
}
