// Dimmer panel — a panel drawn as one card, and its brightness slider as a small
// card over it.
//
// The law: a drag changes only the lamp. The panel's HTML stays as it is, so its
// picture is taken once and the light moves over it. The slider needs a card of
// its own because its input events make the card around it take a new picture
// (packages/react/src/gpu), and a whole panel costs far more than a slider.
//
// Ownership: the demo gives its HTML, its material, where its lit parts stand
// and how the lamp becomes uniforms. The demo's material draws the slider at the
// place the panel keeps free for it ([data-slider-place]).

import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { Surface, SurfaceCanvas, requestGpuFrame, type MaterialManifest, type SurfaceFrameContext, type SurfacePresentation } from '@petepetrash/munari/gpu'
import { createLamp, linearColor, type LinearColor } from './dimmerLamp'
import { colorHex, type Room } from './dimmerRoom'
import { dimmerUnseenManifest } from './dimmerUnseen.material.gen'
import './dimmer.css'

const CANVAS_ID = 'dimmer'
/** The library places a dragged thumb as if it were this wide (sliderPress.ts), so the slider's is. */
export const THUMB_PX = 16
/** The panel's root has this font size in design px, so its computed size gives the scale. */
const ROOT_FONT_PX = 16
/** A pressed part goes down in about a tenth of a second. */
const PRESS_TAU_MS = 45
/** How far down a part stays while it is the chosen one, from 0 (up) to 1 (pressed). */
const CHOSEN_DEPTH = 0.55

export interface Place {
  readonly left: number
  readonly top: number
  readonly width: number
  readonly height: number
}

export interface PanelLayout {
  /** CSS px for one design px. */
  readonly scale: number
  readonly slider: Place
  /** The parts marked [data-raised], in document order. */
  readonly raised: readonly Place[]
}

export interface LampState {
  /** 0 to 1. */
  readonly level: number
  readonly color: LinearColor
  /** 1 while the slider shows its focus ring. */
  readonly focus: number
  /** How far down each raised part is, 0 to 1. */
  readonly pressed: readonly number[]
}

export interface DimmerPanelProps<TUniforms> {
  readonly room: Room
  /** Starts the demo's own class names. */
  readonly name: string
  readonly manifest: MaterialManifest<TUniforms>
  readonly uniformsFor: (layout: PanelLayout, lamp: LampState) => TUniforms
  readonly children: ReactNode
}

function measure(panel: HTMLElement): PanelLayout {
  const origin = panel.getBoundingClientRect()
  const placeOf = (element: Element): Place => {
    const rect = element.getBoundingClientRect()
    return { left: rect.left - origin.left, top: rect.top - origin.top, width: rect.width, height: rect.height }
  }
  const slider = panel.querySelector('[data-slider-place]')
  if (!slider) throw new Error('The dimmer panel keeps no place for its slider')
  return {
    scale: Number.parseFloat(getComputedStyle(panel).fontSize) / ROOT_FONT_PX,
    slider: placeOf(slider),
    raised: [...panel.querySelectorAll('[data-raised]')].map(placeOf),
  }
}

function pressedDepth(part: Element): number {
  if (part.matches(':active, [data-active]')) return 1
  const isChosen = part.getAttribute('aria-pressed') === 'true' || part.hasAttribute('data-checked')
  return isChosen ? CHOSEN_DEPTH : 0
}

export function DimmerPanel<TUniforms>({ room, name, manifest, uniformsFor, children }: DimmerPanelProps<TUniforms>) {
  const { level, color, setLevel } = room
  const look = useRef<HTMLDivElement>(null)
  const [lookSize, setLookSize] = useState<readonly [number, number]>()
  const panel = useRef<HTMLDivElement>(null)
  const layout = useRef<PanelLayout | null>(null)
  const pressed = useRef<number[]>([])
  const focus = useRef(0)
  const isInScene = useRef(false)
  const [lamp] = useState(() => createLamp(level / 100, linearColor(colorHex(color))))

  useEffect(() => {
    lamp.glideTo(level / 100, linearColor(colorHex(color)))
    requestGpuFrame(CANVAS_ID)
  }, [lamp, level, color])

  useEffect(() => {
    const element = panel.current
    if (!element) return
    const observer = new ResizeObserver(() => {
      layout.current = null
      requestGpuFrame(CANVAS_ID)
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  // While the scene draws a Surface that has no `size`, it follows its content's height but not its width.
  useEffect(() => {
    const element = look.current
    if (!element) return
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setLookSize([entry.contentRect.width, entry.contentRect.height])
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  const onPresentationChange = useCallback((presentation: SurfacePresentation) => {
    isInScene.current = presentation === 'scene'
    requestGpuFrame(CANVAS_ID)
  }, [])

  const onFrame = useCallback((ctx: SurfaceFrameContext<TUniforms>) => {
    const element = panel.current
    if (!element) return
    layout.current ??= measure(element)
    // The panel opens unlit, as the page shows it, and lights up once the scene draws it.
    let isMoving = isInScene.current && lamp.step(ctx.dtMs)
    const parts = element.querySelectorAll('[data-raised]')
    const share = 1 - Math.exp(-ctx.dtMs / PRESS_TAU_MS)
    pressed.current = Array.from(parts, (part, index) => {
      const from = pressed.current[index] ?? 0
      const to = pressedDepth(part)
      if (Math.abs(to - from) < 0.01) return to
      isMoving = true
      return from + (to - from) * share
    })
    ctx.setUniforms(uniformsFor(layout.current, { level: lamp.level, color: lamp.color, focus: focus.current, pressed: pressed.current }))
    if (isMoving) requestGpuFrame(CANVAS_ID)
  }, [lamp, uniformsFor])

  const showFocus = (isShown: boolean) => {
    focus.current = isShown ? 1 : 0
    requestGpuFrame(CANVAS_ID)
  }
  const sliderStyle: CSSProperties & { '--level': number; '--light': string } = { '--level': level / 100, '--light': colorHex(color) }

  return (
    <main className="dimmer">
      <SurfaceCanvas id={CANVAS_ID} frameloop="demand" style={{ width: '100%', height: '100%' }}>
        <div ref={look} className="dimmer-look">
          <Surface canvasId={CANVAS_ID} inScene size={lookSize} material={manifest} onFrame={onFrame} onPresentationChange={onPresentationChange}>
            <div ref={panel} className={`dimmer-panel ${name}-panel`}>
              <div className={`dimmer-stage ${name}-stage`}>
                {children}
                <div data-slider-place className={`${name}-slider-place`} />
              </div>
            </div>
          </Surface>
          <div className="dimmer-overlay">
            <div className={`dimmer-stage ${name}-stage`}>
              <div className={`${name}-slider-place`}>
                <Surface canvasId={CANVAS_ID} inScene material={dimmerUnseenManifest} refresh="manual" renderOrder={1}>
                  <div className={`dimmer-slider-card ${name}-slider`} style={sliderStyle}>
                    <input
                      type="range"
                      className="dimmer-slider"
                      aria-label="Brightness"
                      aria-valuetext={`${Math.round(level)}%`}
                      min="0"
                      max="100"
                      step="any"
                      value={level}
                      onChange={(event) => {
                        const next = event.currentTarget.valueAsNumber
                        lamp.follow(next / 100)
                        setLevel(next)
                        requestGpuFrame(CANVAS_ID)
                      }}
                      onFocus={(event) => showFocus(event.currentTarget.matches(':focus-visible'))}
                      onKeyDown={() => showFocus(true)}
                      onPointerDown={() => showFocus(false)}
                      onBlur={() => showFocus(false)}
                    />
                  </div>
                </Surface>
              </div>
            </div>
          </div>
        </div>
      </SurfaceCanvas>
    </main>
  )
}
