// Drag light — a dimmer panel that stays in the scene while its slider is
// dragged, lit by the slider's own fill (?scene=drag-light).
//
// The page exists to answer one question: do the thumb and its light keep up
// with the finger? The panel is captured again for every step of the drag. The
// light is not: this file measures the fill and the raised controls when a frame
// is drawn and hands the boxes to the material. So the light can show a step
// before the picture does. instruments/drag-light measures both.
//
// Ownership: the library captures and draws. dragLight.material.ts lights and
// shades. dragLightOptions.ts lists what the address can turn on.

import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react'
import {
  Surface,
  SurfaceCanvas,
  followPress,
  requestGpuFrame,
  type FollowedPress,
  type SurfaceFrameContext,
  type SurfacePresentation,
} from '@petepetrash/munari/gpu'
import { DragLightPanel } from './DragLightPanel'
import { HOLD_FRAMES, LIGHT, RENDERER } from './dragLightOptions'
import { dragLightManifest, type DragLightUniforms } from './dragLight.material.gen'
import './dragLight.css'

const DragLightThree = lazy(() => import('./DragLightThree').then((m) => ({ default: m.DragLightThree })))

const CANVAS_ID = 'drag-light'
/** The slider's track and thumb, in CSS px, as dragLight.css draws them. */
const TRACK_HEIGHT = 8
const THUMB = 28
const THUMB_HEIGHT = 12
const BUTTON_HEIGHT = 9

type Box = readonly [number, number, number, number]

/** An sRGB hex color as linear light. */
function linearColor(hex: string): readonly [number, number, number, number] {
  const channel = (at: number) => {
    const encoded = Number.parseInt(hex.slice(at, at + 2), 16) / 255
    return encoded <= 0.04045 ? encoded / 12.92 : ((encoded + 0.055) / 1.055) ** 2.4
  }
  return [channel(1), channel(3), channel(5), 0]
}

function boxIn(panel: HTMLElement, element: Element): Box {
  const origin = panel.getBoundingClientRect()
  const rect = element.getBoundingClientRect()
  return [rect.left - origin.left, rect.top - origin.top, rect.width, rect.height]
}

function sliderBox(panel: HTMLElement) {
  const slider = panel.querySelector('input[type="range"]')
  if (!slider) throw new Error('The drag light panel has no slider')
  const [left, top, width, height] = boxIn(panel, slider)
  return { left, width, middle: top + height / 2 }
}

/** The fill and the raised boxes, from the panel's layout and the slider's level. */
function measureLight(panel: HTMLElement, level: number, color: string): DragLightUniforms {
  const { left, width, middle } = sliderBox(panel)
  const thumbLeft = left + (level / 100) * (width - THUMB)
  const raised = [...panel.querySelectorAll('button, input[type="color"]')].map((element) => boxIn(panel, element))
  return {
    fill: [left, middle - TRACK_HEIGHT / 2, thumbLeft + THUMB / 2 - left, TRACK_HEIGHT],
    color: linearColor(color),
    boxes: [[thumbLeft, middle - THUMB / 2, THUMB, THUMB], ...raised],
    shapes: [[THUMB / 2, THUMB_HEIGHT, 0, 0], ...raised.map((box) => [box[3] / 2, BUTTON_HEIGHT, 0, 0] as const)],
  }
}

function GpuPanel({ onPresentationChange }: { onPresentationChange: (presentation: SurfacePresentation) => void }) {
  const [level, setLevel] = useState(60)
  const [color, setColor] = useState('#ff9a3d')
  const panel = useRef<HTMLDivElement>(null)
  const light = useRef({ level, color })
  const held = useRef<DragLightUniforms[]>([])
  // The panel's own rect can be off the screen while the scene draws it.
  const slotLeft = useRef(0)

  const moveLight = useCallback((patch: Partial<{ level: number; color: string }>) => {
    light.current = { ...light.current, ...patch }
    requestGpuFrame(CANVAS_ID)
  }, [])

  const onFrame = useCallback((ctx: SurfaceFrameContext<DragLightUniforms>) => {
    if (!panel.current) return
    if (ctx.pageRect) slotLeft.current = ctx.pageRect.left
    const queue = held.current
    queue.push(measureLight(panel.current, light.current.level, light.current.color))
    if (queue.length > HOLD_FRAMES + 1) queue.shift()
    ctx.setUniforms(queue[0])
    if (HOLD_FRAMES > 0) requestGpuFrame(CANVAS_ID)
  }, [])

  const press = useRef<FollowedPress | null>(null)
  useEffect(() => () => press.current?.cancel(), [])
  const levelAt = (clientX: number) => {
    if (!panel.current) return light.current.level
    const { left, width } = sliderBox(panel.current)
    return Math.min(100, Math.max(0, ((clientX - slotLeft.current - left - THUMB / 2) / (width - THUMB)) * 100))
  }

  const content = (
    <DragLightPanel
      ref={panel}
      level={level}
      color={color}
      onLevel={(next) => {
        setLevel(next)
        moveLight({ level: next })
      }}
      onColor={(next) => {
        setColor(next)
        moveLight({ color: next })
      }}
    />
  )
  return (
    <>
      {LIGHT === 'off' ? (
        <Surface canvasId={CANVAS_ID} inScene onPresentationChange={onPresentationChange}>{content}</Surface>
      ) : (
        <Surface canvasId={CANVAS_ID} inScene material={dragLightManifest} onFrame={onFrame} onPresentationChange={onPresentationChange}>
          {content}
        </Surface>
      )}
      {LIGHT === 'alone' && (
        <div
          className="drag-light-pad"
          onPointerDown={(event) => {
            press.current?.cancel()
            press.current = followPress(event.nativeEvent, {
              move: (move) => moveLight({ level: levelAt(move.clientX) }),
              end: () => {},
            })
            press.current.capture(event.currentTarget)
          }}
        >
          Drag here to move only the light
        </div>
      )}
    </>
  )
}

function PagePanel() {
  const [level, setLevel] = useState(60)
  const [color, setColor] = useState('#ff9a3d')
  return <DragLightPanel level={level} color={color} onLevel={setLevel} onColor={setColor} />
}

export function DragLightApp() {
  const [presentation, setPresentation] = useState<SurfacePresentation>('page')
  if (RENDERER === 'page') {
    return <main className="drag-light" data-presentation="page"><PagePanel /></main>
  }
  if (RENDERER === 'three') {
    return (
      <main className="drag-light" data-presentation={presentation}>
        <Suspense fallback={null}><DragLightThree onPresentationChange={setPresentation} /></Suspense>
      </main>
    )
  }
  return (
    <SurfaceCanvas id={CANVAS_ID} frameloop="demand" style={{ width: '100%', minHeight: '100dvh' }}>
      <main className="drag-light" data-presentation={presentation}><GpuPanel onPresentationChange={setPresentation} /></main>
    </SurfaceCanvas>
  )
}
