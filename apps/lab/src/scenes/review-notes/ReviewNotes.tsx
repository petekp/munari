// Review notes (`?scene=review-notes`) — a design-review thread whose
// notes stick to the thing they are about. Drag a note from the thread onto
// the teapot and it presses onto the glaze; turn the banding wheel and it
// rides along; type into it on the body; tick "Resolved" and it peels off
// and flies home to the thread.
//
// The law: a note lives where it is about, and resolving it means peeling
// it off. Each note is one retained HTML form for its whole life, so its
// text, checkbox and caret survive both trips.
//
// Ownership: this page owns each note's state and intent; the thread owns
// the notes' content and card (ReviewNotesThread.tsx); the pointer module
// owns the wheel's drag (reviewNotesPointer.ts); the board carries motion to
// the scene (reviewNotesBoard.ts); the presenter owns each pose
// (ReviewNotesNoteMesh.tsx); the teapot owns the wheel.

import { useEffect, useId, useMemo, useReducer, useRef, useState } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'
import { cameraDistance, createSurface, followPress, type FollowedPress, Surface, SurfaceCanvas, useSurfaceStatus, useCaptureSupport, type SurfaceHandle } from '@petepetrash/munari'
import { readSurfaceFrameState } from '@petepetrash/munari/advanced'
import { DemoHost } from '../../components/DemoHost'
import { KeepDomFocus } from '../../lib/KeepDomFocus'
import { useLatest } from '../../lib/useLatest'
import { useMediaQuery } from '../../lib/useMediaQuery'
import { BodyFinder, Stand, Teapot, StudioLights } from './ReviewNotesTeapot'
import { ReviewNoteMesh } from './ReviewNotesNoteMesh'
import { createBoard, enterPhase, noteMotion, settleOnPage, type Board } from './reviewNotesBoard'
import { NOTE_H, NOTE_W } from './reviewNotesLaw'
import { focusFrame, startWheelTurn, startWheelTurnFromNote, turnToFace } from './reviewNotesPointer'
import { NOTES, NoteCard, bodyReadout, type NoteState } from './ReviewNotesThread'
import './reviewNotes.css'

const FOV = 30

export function ReviewNotesApp() {
  return <DemoHost className="rn-host"><ReviewNotesPage /></DemoHost>
}

/** A camera at the distance where one world unit is one CSS px at z = 0,
 *  so the page note and its flat pose in the scene share every pixel. */
function CameraRig() {
  // SAFETY: SurfaceCanvas creates a PerspectiveCamera; this canvas does not ask for an orthographic one.
  const camera = useThree(s => s.camera) as THREE.PerspectiveCamera
  const size = useThree(s => s.size)
  useFrame(() => {
    const distance = cameraDistance(size.height, FOV)
    if (camera.fov !== FOV || camera.position.z !== distance) {
      camera.fov = FOV
      camera.position.set(0, 0, distance)
      // The camera sits 1.87 canvas heights back, so under a 482 px canvas
      // `distance - 900` reached zero and nothing drew. The nearest content,
      // a returning note's arc, comes to z ≈ 420: in front of the camera on
      // canvases taller than about 226 px.
      camera.near = Math.max(1, distance - 900)
      camera.far = distance + 1200
      camera.lookAt(0, 0, 0)
      camera.updateProjectionMatrix()
    }
  })
  return null
}

function ReviewNotesPage() {
  const canvasId = useId()
  const supported = useCaptureSupport()
  const byFinger = useMediaQuery('(pointer: coarse)')
  const board = useMemo<Board>(() => {
    const b = createBoard()
    for (const spec of NOTES) b.notes.set(spec.id, noteMotion(spec.pinAt, spec.delay))
    return b
  }, [])
  const handles = useMemo(() => new Map(NOTES.map(spec => [spec.id, createSurface(`review-${spec.id}`)] as const)), [])
  const [notes, setNotes] = useState<Record<string, NoteState>>(() => Object.fromEntries(NOTES.map(spec => [spec.id, {
    text: spec.text, resolved: false, inScene: spec.pinAt !== null, anchor: null,
  }])))
  const slots = useRef(new Map<string, HTMLDivElement>())
  const holders = useRef(new Map<string, HTMLDivElement>())
  const stageRef = useRef<HTMLElement>(null)
  const canvasHostRef = useRef<HTMLDivElement>(null)
  const update = (id: string, change: Partial<NoteState>) => setNotes(current => ({ ...current, [id]: { ...current[id], ...change } }))

  const engine = useSurfaceStatus(handleOf(handles, 'draft')).engine
  useEffect(() => {
    // Browser probes read the board to find a note on the curved body.
    if (import.meta.env.DEV) Object.assign(window, { __reviewNotes: board })
  }, [board])

  const grab = (id: string, event: React.PointerEvent) => {
    const motion = board.notes.get(id)
    const surface = handles.get(id)
    if (!event.isTrusted || event.button !== 0 || !motion || !surface || motion.phase !== 'page' || !takesNotes(id)) return
    if (readSurfaceFrameState(surface).presentation !== 'page') return
    event.preventDefault()
    focusFrame()
    const startX = event.clientX, startY = event.clientY
    const holder = holders.current.get(id)
    const host = canvasHostRef.current
    let held = false
    const follow = (e: PointerEvent) => {
      const dx = e.clientX - startX, dy = e.clientY - startY
      motion.dx = dx
      motion.dy = dy
      board.wake?.()
      // The body is found under the note's centre, not under the hand on its header.
      const c = host?.getBoundingClientRect()
      const slot = slots.current.get(id)?.getBoundingClientRect()
      if (slot) {
        board.pointer.x = slot.left + slot.width / 2 + dx - (c?.left ?? 0)
        board.pointer.y = slot.top + slot.height / 2 + dy - (c?.top ?? 0)
      }
      if (holder && readSurfaceFrameState(surface).presentation === 'page') holder.style.translate = `${dx}px ${dy}px`
    }
    const move = (e: PointerEvent) => {
      // The scene refused the note mid-drag and sent it back to the thread.
      if (held && motion.phase !== 'held') return press.cancel()
      // Another finger or the opening pin took the note, or the scene refused it, before this press became a drag.
      if (!held && (motion.phase !== 'page' || refusedNotes.current.has(id))) return press.cancel()
      if (!held) {
        if (Math.hypot(e.clientX - startX, e.clientY - startY) < 5) return
        held = true
        enterPhase(motion, 'held')
        // A seed grabbed before its opening pin is placed by the hand, not the pin.
        motion.pinAt = null
        update(id, { inScene: true })
      }
      follow(e)
    }
    const end = (release: PointerEvent | null) => {
      drags.current.delete(press)
      // Not dragged far enough to lift, or a refusal or renderer loss already sent the note home.
      if (!held || motion.phase !== 'held') return
      board.wake?.()
      // The note lands where it is let go, which can differ from the last move.
      if (release) follow(release)
      const inScene = readSurfaceFrameState(surface).presentation === 'scene'
      motion.dropAt = release ? board.hitAt?.(board.pointer.x, board.pointer.y) ?? null : null
      // A note still in the page waits for the scene only while a renderer can take it.
      if (release && (inScene || (motion.dropAt && !rendererGone.current))) {
        // A note put back on the body is open again, unless it was ticked on the way to peel off.
        if (motion.dropAt && !motion.peelOnLanding) update(id, { resolved: false })
        // The scene lands the note on the body or flies it home once it holds it.
        enterPhase(motion, 'dropped')
      } else if (inScene) {
        enterPhase(motion, 'returning')
      } else {
        // Let go off the body, or cancelled, before the scene took the note: it never left the page.
        settleOnPage(motion)
        if (holder) holder.style.translate = ''
        update(id, { inScene: false })
      }
    }
    const press = followPress(event.nativeEvent, { move, end })
    drags.current.add(press)
  }

  // The grip button's path onto the body: the note flies from its slot to the free spot facing the viewer.
  const place = (id: string) => {
    const motion = board.notes.get(id)
    const surface = handles.get(id)
    if (!motion || !surface || motion.phase !== 'page' || !takesNotes(id)) return
    if (readSurfaceFrameState(surface).presentation !== 'page') return
    const spot = board.frontAt?.()
    if (!spot) return
    motion.pinAt = null
    motion.dropAt = spot
    motion.wholeSheet = true
    enterPhase(motion, 'dropped')
    update(id, { inScene: true, resolved: false })
    board.wake?.()
  }

  const resolve = (id: string, resolved: boolean) => {
    update(id, { resolved })
    const motion = board.notes.get(id)
    if (!motion) return
    // A seed ticked before its opening pin stays in the thread.
    if (resolved && motion.phase === 'page' && motion.pinAt) {
      motion.pinAt = null
      update(id, { inScene: false })
    }
    if (resolved && motion.phase === 'stuck') {
      enterPhase(motion, 'peeling')
      board.wake?.()
    }
    // A note ticked on its way onto the body peels off once it lands.
    motion.peelOnLanding = resolved && (motion.phase === 'held' || motion.phase === 'dropped' || motion.phase === 'landing')
  }

  const faceNote = (id: string) => {
    const anchor = board.notes.get(id)?.anchor
    if (anchor) turnToFace(board, anchor.theta)
  }
  // Whether the last input was a key, as :focus-visible decides. The library
  // focuses a pressed note after the press's pointerup, so a flag held only
  // while the pointer is down misses it.
  const keyboardInput = useRef(false)
  useEffect(() => {
    const key = () => { keyboardInput.current = true }
    const press = () => { keyboardInput.current = false }
    window.addEventListener('keydown', key, true)
    window.addEventListener('pointerdown', press, true)
    return () => { window.removeEventListener('keydown', key, true); window.removeEventListener('pointerdown', press, true) }
  }, [])
  // A keyboard user tabbing into a note on the body sees it turn to face them; a press leaves the wheel where it is.
  const faceFocused = (id: string) => {
    if (keyboardInput.current && board.notes.get(id)?.phase === 'stuck') faceNote(id)
  }

  // Drags in progress; leaving the page mid-drag cancels them so no window listener outlives it.
  const drags = useRef(new Set<FollowedPress>())
  useEffect(() => () => { for (const press of [...drags.current]) press.cancel() }, [])
  // A lost renderer that was not replaced takes no notes until a new one is created.
  const rendererGone = useRef(false)
  // A new renderer changes no note's state, so the grips need their own render to enable again.
  const [, rerenderGrips] = useReducer((n: number) => n + 1, 0)
  // Notes whose Surface the scene refuses; they stay in the thread until it accepts them again.
  const refusedNotes = useRef(new Set<string>())
  // Whether the scene can take this note now: a drag or the grip button may start.
  const takesNotes = (id: string) => supported && !refusedNotes.current.has(id) && !rendererGone.current
  const noteRefusal = (id: string, refused: boolean) => {
    if (!refused) return void refusedNotes.current.delete(id)
    refusedNotes.current.add(id)
    returnToThread(id)
  }
  // The scene will never take or keep a note whose Surface is refused, or
  // whose renderer was lost: it goes back to its thread slot.
  const returnToThread = (id: string) => {
    const motion = board.notes.get(id)
    if (motion) settleOnPage(motion)
    const holder = holders.current.get(id)
    if (holder) holder.style.translate = ''
    update(id, { inScene: false, anchor: null })
    board.wake?.()
  }

  const onBodyCount = NOTES.filter(spec => notes[spec.id].anchor !== null && !notes[spec.id].resolved).length
  const resolvedCount = NOTES.filter(spec => notes[spec.id].resolved).length

  return (
    <div className="rn-page">
      <aside className="rn-thread" aria-label="Review thread">
        <header className="rn-thread-head">
          <p className="rn-kicker">Design review 3 · 23 Nov</p>
          <h1 className="rn-thread-title">Teapot No. 7</h1>
          <p className="rn-meta">Stoneware, kaki glaze, cone 10 reduction<br />1.4 L · Ø 194 mm</p>
        </header>
        <ol className="rn-list">
          {NOTES.map(spec => {
            const state = notes[spec.id]
            const surface = handleOf(handles, spec.id)
            const yours = spec.author === 'You'
            const placeholder = !yours ? undefined : byFinger ? 'Write a note, then drag it onto the teapot' : 'Write a note'
            const card = <NoteCard spec={spec} state={state} placeholder={placeholder} canStick={takesNotes(spec.id) && !state.inScene} onText={text => update(spec.id, { text })} onResolved={r => resolve(spec.id, r)} onGrab={event => grab(spec.id, event)} onPlace={() => place(spec.id)} onFocus={() => faceFocused(spec.id)} />
            return (
              <li key={spec.id} className="rn-item" data-yours={yours || undefined}>
                <div className="rn-slot" ref={el => { if (el) slots.current.set(spec.id, el); else slots.current.delete(spec.id) }}>
                  <button
                    type="button"
                    className="rn-placeholder"
                    hidden={!state.anchor}
                    onClick={() => faceNote(spec.id)}
                    aria-label={`Turn the wheel to ${yours ? 'your' : `${spec.author}’s`} note`}
                  >
                    <span className="rn-placeholder-dot" />
                    <span className="rn-placeholder-kicker">On the teapot</span>
                    <span className="rn-placeholder-who">{yours ? 'Your note' : spec.author}</span>
                    <span className="rn-placeholder-where">{state.anchor ? bodyReadout(state.anchor) : ''}</span>
                  </button>
                  <div className="rn-holder" ref={el => { if (el) holders.current.set(spec.id, el); else holders.current.delete(spec.id) }}>
                    {supported && <SceneRefusal surface={surface} onChange={refused => noteRefusal(spec.id, refused)} />}
                    {supported ? (
                      <Surface.Root
                        surface={surface}
                        canvasId={canvasId}
                        inScene={state.inScene}
                        onPresentationChange={presentation => {
                          const holder = holders.current.get(spec.id)
                          if (presentation === 'scene' && holder) holder.style.translate = ''
                        }}
                      >
                        <Surface.HTML size={[NOTE_W, NOTE_H]} pageClassName="rn-note-page">{card}</Surface.HTML>
                      </Surface.Root>
                    ) : card}
                  </div>
                </div>
              </li>
            )
          })}
        </ol>
        <p className="rn-hint">
          {!supported
            ? 'This browser cannot draw HTML into the scene, so the notes stay in the thread.'
            : byFinger
              ? 'Drag your note onto the teapot by its header, or tap the dots in its header. Drag the wheel to turn it. Tap a note’s “On the teapot” card to turn the wheel to it. Tick Resolved to peel a note off.'
              : 'Drag your note onto the teapot by its header, or Tab to the dots in its header and press Enter. Drag the wheel to turn it. Click a note’s “On the teapot” card to turn the wheel to it. Tick Resolved to peel a note off.'}
        </p>
      </aside>
      <section ref={stageRef} className="rn-stage" aria-label="Teapot on a banding wheel" onPointerDown={event => startWheelTurn(event.nativeEvent, board, drags.current)}>
        <div className="rn-statement">
          <h2>{statement(onBodyCount, resolvedCount)}</h2>
        </div>
        <p className="rn-readout">
          <WheelReadout board={board} />
          <span>Notes {NOTES.length}</span>
          <span>On the body {onBodyCount}</span>
          <span>Resolved {resolvedCount}</span>
          <span>{engine === 'snapdom' ? 'snapDOM' : engine === 'html-in-canvas' ? 'HTML-in-canvas' : 'Page only'}</span>
        </p>
      </section>
      <div ref={canvasHostRef} className="rn-canvas">
        <SurfaceCanvas
          softwareRendering="allow"
          id={canvasId}
          pointerMode="surfaces"
          shadows
          // The notes are lit by StudioLights, as the teapot is.
          lighting="none"
          gl={{ alpha: true }}
          camera={{ fov: FOV, position: [0, 0, 1600] }}
          onCreated={state => {
            if (rendererGone.current) rerenderGrips()
            rendererGone.current = false
            state.gl.setClearAlpha(0)
          }}
          // Every note is back in its thread slot by now; the board forgets where they were on the body.
          onRendererLost={() => {
            rendererGone.current = true
            for (const spec of NOTES) returnToThread(spec.id)
          }}
        >
          <KeepDomFocus />
          <CameraRig />
          <StudioLights />
          <Stand stageRef={stageRef} board={board}>
            <Teapot board={board} />
          </Stand>
          <BodyFinder board={board} noteWidth={NOTE_W} noteHeight={NOTE_H} />
          {NOTES.map(spec => (
            <Surface.Scene key={spec.id} surface={handleOf(handles, spec.id)}>
              <ReviewNoteMesh
                id={spec.id}
                surface={handleOf(handles, spec.id)}
                board={board}
                slotRef={{ get current() { return slots.current.get(spec.id) ?? null } }}
                onPress={event => startWheelTurnFromNote(event, board, drags.current)}
                onStuck={anchor => update(spec.id, { anchor })}
                onReturned={() => update(spec.id, { inScene: false, anchor: null })}
              />
            </Surface.Scene>
          ))}
        </SurfaceCanvas>
      </div>
    </div>
  )
}

/** Reports whether the scene refuses the Surface, at mount and each time that changes. */
function SceneRefusal({ surface, onChange }: { surface: SurfaceHandle; onChange: (refused: boolean) => void }) {
  const refused = !useSurfaceStatus(surface).supported
  const handler = useLatest(onChange)
  useEffect(() => { handler.current(refused) }, [refused, handler])
  return null
}

function handleOf(handles: ReadonlyMap<string, SurfaceHandle>, id: string): SurfaceHandle {
  const handle = handles.get(id)
  if (!handle) throw new Error(`No Surface handle for review note "${id}"`)
  return handle
}

const COUNT_WORDS = ['No', 'One', 'Two', 'Three']
function statement(onBody: number, resolved: number): string {
  const open = `${COUNT_WORDS[onBody] ?? onBody} ${onBody === 1 ? 'note' : 'notes'} on the body`
  return resolved ? `${open}, ${COUNT_WORDS[resolved]?.toLowerCase() ?? resolved} resolved` : open
}

/** The wheel's reading at the index mark, updated after each frame that turns it. */
function WheelReadout({ board }: { board: Board }) {
  const [degrees, setDegrees] = useState(0)
  useEffect(() => {
    const read = () => {
      const d = Math.round(THREE.MathUtils.radToDeg(-board.spin.angle))
      setDegrees(((d % 360) + 360) % 360)
    }
    read()
    board.onWheelTurn = read
    return () => { board.onWheelTurn = null }
  }, [board])
  return <span>Wheel {degrees}°</span>
}
