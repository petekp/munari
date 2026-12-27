// Gravity's Surface presentation keeps each word's React instance while the
// paragraph reflows. Physics and hit testing use the existing gravity law.
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useFrame } from '@react-three/fiber'
import type { Group } from 'three'
import { Surface, SurfaceCanvas, followPress, type FollowedPress, getCanvasViewport, useSurfaceDriver, useSurfaceNodes, type SurfacePresentation } from '@petepetrash/munari'
import { createSurfaceWordMaterial } from './gravityNodes'
import { boundsFromViewport, hitTestBody, releaseBody, settleInstant, spawnBody, trackPointer } from './gravityLaw'
import { GravityWorld, type GravitySceneState, type WordFlight } from './gravityWorld'

const CANVAS_ID = 'gravity'
const CLIENT_ORIGIN = { left: 0, top: 0 }

function WordMaterial() {
  const surface = useSurfaceNodes()
  const material = useMemo(() => createSurfaceWordMaterial(surface), [surface])
  useLayoutEffect(() => () => material.dispose(), [material])
  return <primitive object={material} attach="material" />
}

function FallingWord({ flight }: { flight: WordFlight }) {
  const group = useRef<Group>(null)
  useSurfaceDriver(({ target }) => target === 'scene' ? 1 : 0)
  useFrame(() => {
    const body = flight.body
    group.current?.position.set(body.x, body.y, 0)
    if (group.current) group.current.rotation.z = body.angle
  }, -1)
  return <group ref={group} position={[flight.body.x, flight.body.y, 0]}>
    <Surface.Mesh
      placement="manual"
      scale={[1, -1, 1]}
      pointerEvents="none"
      geometry={<planeGeometry args={[flight.width, flight.height]} />}
      material={<WordMaterial />}
    />
  </group>
}

export function GravitySurfaces({ words }: { words: readonly string[] }) {
  const state = useMemo<GravitySceneState>(() => ({ flights: new Map(), wake: () => {}, reduced: false }), [])
  const [requested, setRequested] = useState<ReadonlySet<number>>(() => new Set())
  const elements = useRef(new Map<number, HTMLSpanElement>())
  const press = useRef<FollowedPress | null>(null)
  const justPulled = useRef<number | null>(null)
  useEffect(() => {
    const query = matchMedia('(prefers-reduced-motion: reduce)')
    const sync = () => { state.reduced = query.matches }
    sync(); query.addEventListener('change', sync)
    return () => query.removeEventListener('change', sync)
  }, [state])
  useEffect(() => {
    // Only the gesture that pulls a word suppresses its resulting click.
    // Moving the node can suppress that click in the browser altogether.
    const down = () => { justPulled.current = null }
    // The press that pulled a word selects no text on its way.
    const keepSelection = (event: MouseEvent) => { if (press.current) event.preventDefault() }
    const click = (event: MouseEvent) => {
      const skip = justPulled.current
      justPulled.current = null
      const canvas = getCanvasViewport(CANVAS_ID)
      if (!canvas) return
      for (const [id, flight] of state.flights) {
        if (id === skip || !flight.body.asleep || !flight.presented || flight.returning) continue
        if (!hitTestBody(flight.body, event.clientX - canvas.left, event.clientY - canvas.top)) continue
        event.preventDefault(); event.stopPropagation()
        flight.returning = true
        setRequested(current => { const next = new Set(current); next.delete(id); return next })
        return
      }
    }
    window.addEventListener('pointerdown', down, true)
    window.addEventListener('mousedown', keepSelection, true)
    window.addEventListener('click', click)
    return () => { press.current?.cancel(); window.removeEventListener('pointerdown', down, true); window.removeEventListener('mousedown', keepSelection, true); window.removeEventListener('click', click) }
  }, [state])
  const hold = (flight: WordFlight, event: React.PointerEvent) => {
    const { body } = flight
    const originOf = () => flight.clientSpace ? CLIENT_ORIGIN : getCanvasViewport(CANVAS_ID)
    const from = originOf() ?? CLIENT_ORIGIN
    const dx = event.clientX - from.left - body.x, dy = event.clientY - from.top - body.y
    const hand = { x: event.clientX, y: event.clientY, vx: 0, vy: 0, t: event.timeStamp }
    body.held = true
    press.current = followPress(event.nativeEvent, {
      move({ clientX, clientY, timeStamp }) {
        trackPointer(hand, clientX, clientY, timeStamp)
        const origin = originOf()
        if (!origin) return
        body.x = clientX - origin.left - dx; body.y = clientY - origin.top - dy
        body.vx = hand.vx; body.vy = hand.vy
        state.wake()
      },
      end(release) {
        press.current = null
        releaseBody(body, hand, release, Math.random())
        state.wake()
      },
    })
  }
  const pull = (id: number, event: React.PointerEvent) => {
    if (event.button !== 0 || press.current || state.flights.has(id)) return
    const element = elements.current.get(id)
    if (!element) return
    const canvas = getCanvasViewport(CANVAS_ID)
    const origin = canvas ?? CLIENT_ORIGIN
    const rect = element.getBoundingClientRect()
    const body = spawnBody(id, { x: rect.left - origin.left, y: rect.top - origin.top, w: rect.width, h: rect.height }, { vx: 0, vy: 0 }, 0)
    if (state.reduced) { if (canvas) settleInstant(body, boundsFromViewport(canvas.width, canvas.height), [...state.flights.values()].map(flight => flight.body)) }
    const flight = { body, width: rect.width, height: rect.height, presented: false, returning: false, clientSpace: !canvas }
    state.flights.set(id, flight)
    if (!state.reduced) hold(flight, event)
    justPulled.current = id
    setRequested(current => new Set([...current, id]))
  }
  const presented = (id: number, holder: SurfacePresentation) => {
    const flight = state.flights.get(id)
    if (!flight) return
    flight.presented = holder === 'scene'
    if (holder === 'page' && flight.returning) state.flights.delete(id)
    state.wake()
  }
  useEffect(() => {
    Object.assign(window, { __gravityApi: { flights: () => [...state.flights.values()].map(flight => ({ ...flight.body, presented: flight.presented, returning: flight.returning })), elements: () => [...elements.current.values()] } })
    return () => { Reflect.deleteProperty(window, '__gravityApi') }
  }, [state])
  return <div className="gv-page">
    <p className="gv-poem">
      {words.map((word, id) => <Fragment key={id}>
        {id > 0 ? ' ' : null}
        <Surface.Root name={`gravity-word-${id}`} canvasId={CANVAS_ID} inScene={requested.has(id)} onPresentationChange={hold => presented(id, hold)}>
          <Surface.HTML as="span" layout="reflow">
            <span ref={element => { if (element) elements.current.set(id, element); else elements.current.delete(id) }} className="gv-word" onPointerDown={event => pull(id, event)}>{word}</span>
          </Surface.HTML>
          <Surface.Scene>{state.flights.has(id) && <FallingWord flight={state.flights.get(id)!} />}</Surface.Scene>
        </Surface.Root>
      </Fragment>)}
    </p>
    <p className="gv-hint">Drag a word out and drop it. Click a fallen word to put it back.</p>
    <SurfaceCanvas id={CANVAS_ID} softwareRendering="allow" pointerMode="surfaces" className="gv-overlay" orthographic camera={{ position: [0, 0, 1], near: 0.01, far: 10 }} gl={{ alpha: true, antialias: false, depth: false }} frameloop="demand" dpr={[1, 2]} style={{ position: 'fixed', inset: 0 }}>
      <GravityWorld state={state} />
    </SurfaceCanvas>
  </div>
}
