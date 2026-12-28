// The crystal scene — the mouse pointer as a hand-sized lump of cut glass,
// lying on a live page it refracts.
//
// The law: WHAT YOU CLICK IS WHAT YOU SEE. The page is one Surface drawn as
// a full-viewport quad, and the arrow is a cut solid of glass floating 110px
// over it — an actual stone with a crown, a girdle and a pavilion, not a
// picture of one. The shader traces a ray from the camera into a crown
// facet, lets it bounce between the inside faces until its light runs out,
// and follows what escapes downward across the air gap to the page. At the
// tip the page arrives displaced by 48.1 CSS px, and over the body by 130
// (measured 2026-08-26) — the tip looks through the thinnest wedge on the
// stone, so it is the steadiest place on it and the least displaced.
// Nothing on the page moved. A click delivered at the hand's own coordinates
// would land on whatever the glass slid out of the way, so the pointer relay
// is handed the SAME trace the shader drew with. Turn it off with the switch
// and the demo becomes its own counter-example: aim at G, get B.
//
// A finger has no hover, so the glass does not stand in for it. The glass stays
// where it lies, a tap types the key seen at the finger, through the glass or
// beside it, and a finger that travels carries the glass along without covering
// the tip.
//
// The fault this scene exists to press on: an overlay cursor drawn in CSS
// can be any shape you like and refracts nothing, because it has no access
// to the pixels under it. A canvas cursor drawn over a screenshot refracts
// a dead picture. This one is a solid lens over a page that is still laying
// out — the clock keeps running, the keys still take clicks, and every key
// you press is a key that was read through the stone.
//
// What it costs, stated plainly: the page is a texture for its whole life,
// so there is no native text selection anywhere on it. Same as the gallery.
// Everything here is a button, which the relay carries perfectly, and the
// scene is about pointing rather than reading.
//
// Ownership: this module owns the page, the hand and the pointer
// correction. The pose is decided in `crystalMaterial.tsx` — one copy, so
// the eye and the hand cannot disagree. Shape and physics are
// `crystalLaw.ts`, pixels `crystalNodes.ts`, numbers `crystalTuning.ts`.

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useThree } from '@react-three/fiber'
import * as THREE from 'three'
import { SceneSurface, SurfaceCanvas, followPress, useRestClock, useSurfaceHandle, type FollowedPress } from '@petepetrash/munari'
import { showChrome } from '../../bareMode'
import { PixelPerfect } from '../../lib/PixelPerfect'
import { PHONE, UPRIGHT_BELOW_W } from '../../lib/phoneWindow'
import { useMediaQuery } from '../../lib/useMediaQuery'
import { CrystalTweaks } from './CrystalTweaks'
import { CRYSTAL_CANVAS_ID, CrystalMaterial, type CrystalDrive } from './crystalMaterial'
import { bendAt, tipScreenPoint, REST_FRAME, type CrystalFrame } from './crystalLaw'
import { crystalRestClock } from './crystalRest'
import { useTenthSecond } from '../../lib/restingTenthSecond'
import { FINGER_TRAVEL_PX } from '../../lib/fingerTravel'
import { crystalTuning as tune } from './crystalTuning'
import './crystal.css'

const FOV = 42

// Every copy of the page prints the rest clock's time, so a stalled capture is
// distinguishable from ordinary drift — the same clock the refraction scene
// runs, and for the same reason. At rest the clock holds and the interval
// stops, so the page stops changing.
// ── the page under the glass ───────────────────────────────────────────

// A real keyboard's rows, because the point is that you can aim at one
// letter and hit the one beside it. The key's size, 48px in crystal.css, is
// what makes the miss legible: the bend at the hotspot is 48.1px and the pitch
// here is 52 including the gap, so an uncorrected click lands a whole key away,
// and downward — a different letter AND a different coloured row, not a near
// miss you could argue about.
//
// Twelve keys in a row do not fit a phone. There the digits and the letters stand
// in order, in rows that leave each key large enough for a finger.
const PAD_ROWS = {
  wide: ['1234567890-=', 'QWERTYUIOP[]', "ASDFGHJKL;'\\", 'ZXCVBNM,./ ⌫'],
  upright: ['123456', '7890AB', 'CDEFGH', 'IJKLMN', 'OPQRST', 'UVWXYZ'],
  sideways: ['123456789', '0ABCDEFGH', 'IJKLMNOPQ', 'RSTUVWXYZ'],
} as const

type PadLayout = keyof typeof PAD_ROWS

function usePadLayout(): PadLayout {
  const isPhone = useMediaQuery(PHONE)
  const isNarrow = useMediaQuery(`(width < ${UPRIGHT_BELOW_W}px)`)
  if (!isPhone) return 'wide'
  return isNarrow ? 'upright' : 'sideways'
}

// `parked` reaches the captured tree as an attribute because CSS cannot get
// there any other way: the source host is a child of the CANVAS element, so
// no selector rooted at `.crystal-page` matches anything in here. The relay
// mirrors whatever cursor this content computes onto the canvas, and while
// the crystal is parked that has to be the real arrow again.
function Pad({ parked, layout }: { parked: boolean; layout: PadLayout }) {
  const tick = useTenthSecond(crystalRestClock)
  const [typed, setTyped] = useState('')
  const press = (ch: string) => {
    if (ch === '⌫') setTyped((s) => s.slice(0, -1))
    else setTyped((s) => (s + ch).slice(-24))
  }
  return (
    <div className="crystal-page-inner" data-parked={parked || undefined}>
      <div className="crystal-readout">
        <span className="crystal-typed">{typed || ' '}</span>
        <span className="crystal-tick">
          <i>live</i>
          {tick}s
        </span>
      </div>
      <div className="crystal-pad">
        {PAD_ROWS[layout].map((row, r) => (
          <div key={row} className="crystal-row" data-row={r}>
            {[...row].map((ch, i) => (
              <button
                key={`${ch}${i}`}
                type="button"
                className="crystal-key"
                data-key={ch === ' ' ? 'SPACE' : ch}
                aria-label={ch === ' ' ? 'Space' : ch === '⌫' ? 'Backspace' : undefined}
                onClick={() => press(ch === ' ' ? ' ' : ch)}
              >
                {ch === ' ' ? '␣' : ch}
              </button>
            ))}
          </div>
        ))}
      </div>
    </div>
  )
}

// The sheet covers its canvas, so its size and its origin are the canvas's own.
function CrystalSheet({
  page,
  source,
  raycast,
  policy,
  drive,
  frame,
  eye,
}: {
  page: ReturnType<typeof useSurfaceHandle>
  source: ReactNode
  raycast: THREE.Object3D['raycast']
  policy: React.RefObject<{ w: number; h: number }>
  drive: React.RefObject<CrystalDrive>
  frame: React.RefObject<CrystalFrame>
  eye: React.RefObject<[number, number, number]>
}) {
  const size = useThree((s) => s.size)
  useRestClock(crystalRestClock)
  useLayoutEffect(() => {
    policy.current.w = size.width
    policy.current.h = size.height
  }, [policy, size.width, size.height])
  return (
    <SceneSurface.Root surface={page}>
      {/* The pad's clock ticks on a timer, not on the user's input. */}
      <SceneSurface.HTML size={[size.width, size.height]} live>{source}</SceneSurface.HTML>
      <SceneSurface.Mesh
        surface={page}
        placement="manual"
        frustumCulled={false}
        raycast={raycast}
        geometry={<planeGeometry args={[size.width, size.height]} />}
        material={<CrystalMaterial drive={drive} frame={frame} eye={eye} tune={tune} />}
      />
    </SceneSurface.Root>
  )
}

// ── the scene ──────────────────────────────────────────────────────────

export function CrystalApp() {
  const page = useSurfaceHandle('crystal-page')
  const layout = usePadLayout()

  // The hand's client point before its first move; the sheet itself is sized from its canvas.
  // oxlint-disable-next-line lab-scenes/no-window-size -- a client-space seed, not a mapping into the canvas
  const [seed] = useState(() => ({ x: window.innerWidth / 2, y: window.innerHeight / 2 }))

  const [corrected, setCorrected] = useState(true)

  // Parking, for tuning. The crystal is normally welded to the hand, which
  // makes every knob on the panel unreachable: walking the pointer over to a
  // slider drags the thing you are trying to look at along with it. So `p`
  // freezes it wherever it stands and hands the OS pointer back.
  //
  // The KEY is the control and the checkbox only reports it. Ticking a box
  // is itself a walk across the screen, so a box on its own could never park
  // the crystal anywhere you wanted it.
  const [parked, setParked] = useState(false)
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'p' && e.key !== 'P') return
      if (e.repeat || e.metaKey || e.ctrlKey || e.altKey) return
      setParked((v) => !v)
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [])

  // Refs, because pointer moves and frames must not cost a render: the
  // pointer listener writes `drive` and `hand`, the frame loop writes `frame`
  // and `eye`, and `policy` mirrors the committed state for the listener and
  // the raycast, which are both built once and read it later.
  const drive = useRef<CrystalDrive>({ x: seed.x, y: seed.y })
  // Where the hand actually is, recorded even while parked — otherwise
  // unparking leaves the crystal sitting where it was until the next
  // pointermove, which on a hand already holding still never comes.
  const hand = useRef({ x: seed.x, y: seed.y })
  const frame = useRef<CrystalFrame>({ ...REST_FRAME, rot: [...REST_FRAME.rot] })
  const eye = useRef<[number, number, number]>([seed.x, seed.y, 1000])
  const policy = useRef({ corrected: true, parked: false, finger: false, w: seed.x * 2, h: seed.y * 2 })
  const sheet = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    policy.current.corrected = corrected
    policy.current.parked = parked
  }, [corrected, parked])

  // Capture phase, and on `window` rather than on the canvas: the sheet
  // covers the viewport, so the trusted move is consumed over the scene geometry
  // before it bubbles anywhere a scene could hear it.
  //
  // `isTrusted` because the relay dispatches synthetic moves INTO the parked
  // page, and hearing those as the hand would make the crystal chase its own
  // reflection (relay.ts — the same seam fisheye guards).
  useEffect(() => {
    let carry: FollowedPress | null = null
    const standAt = (x: number, y: number) => {
      hand.current.x = x
      hand.current.y = y
      // Parked: the hand goes on moving and the drive does not, so the
      // spring settles where it was left. Nothing downstream needs telling —
      // the raycast reads the DRAWN pose, so a click under the parked glass
      // is corrected by the parked glass, and a click away from it is not
      // corrected at all, which is what `bendAt` returns off the solid.
      if (policy.current.parked) return
      drive.current.x = x
      drive.current.y = y
    }
    const move = (e: PointerEvent) => {
      if (!e.isTrusted || e.pointerType === 'touch') return
      policy.current.finger = false
      standAt(e.clientX, e.clientY)
    }
    const down = (start: PointerEvent) => {
      if (!start.isTrusted) return
      policy.current.finger = start.pointerType === 'touch'
      const { target } = start
      const onSheet = target === sheet.current || (target instanceof Element && target.closest('canvas') !== null)
      if (!policy.current.finger || !start.isPrimary || !onSheet) return
      let from: PointerEvent | null = null
      carry = followPress(start, {
        move(e) {
          if (from) {
            const { w, h } = policy.current
            standAt(
              Math.min(w, Math.max(0, hand.current.x + e.clientX - from.clientX)),
              Math.min(h, Math.max(0, hand.current.y + e.clientY - from.clientY)),
            )
          }
          const travels = Math.hypot(e.clientX - start.clientX, e.clientY - start.clientY) >= FINGER_TRAVEL_PX
          if (from || travels) from = e
        },
        end() {
          carry = null
        },
      })
    }
    window.addEventListener('pointermove', move, { capture: true })
    window.addEventListener('pointerdown', down, { capture: true })
    return () => {
      carry?.cancel()
      window.removeEventListener('pointermove', move, { capture: true })
      window.removeEventListener('pointerdown', down, { capture: true })
    }
  }, [])

  // Let go, and the tip is back on the hand this frame rather than at the
  // next twitch of it.
  useEffect(() => {
    if (parked) return
    drive.current.x = hand.current.x
    drive.current.y = hand.current.y
  }, [parked])

  // The correction. Munari's own relay carries the event from here into the
  // page's parked subtree, so mutating the hit's uv is the whole of it —
  // there is no second copy of the enter/leave bookkeeping to keep in step.
  //
  // The pose read here is the one the last DRAWN frame used, up to one frame
  // behind the pointer this ray came from. Tracing the POINTER through a
  // crystal that has not caught up to it is a query the bend field answers
  // badly: on a 900px/s sweep, 6px of stale tip put the hit 141px from the
  // hand and moved it 170px between two consecutive moves — keys lighting up
  // three away from the cursor (measured 2026-08-26). Tracing the TIP holds
  // the query and the solid together, and that drops to 9px.
  const raycast = useMemo<THREE.Object3D['raycast']>(
    () =>
      function (this: THREE.Mesh, raycaster, intersects) {
        const hits: THREE.Intersection[] = []
        THREE.Mesh.prototype.raycast.call(this, raycaster, hits)
        const p = policy.current
        for (const hit of hits) {
          if (hit.uv && p.corrected) {
            // uv's v runs up and the law's y runs down; the same flip the
            // fragment shader makes, and the only conversion on this path.
            //
            // Following, the hotspot IS the tip, so the query goes there.
            // Parked, or under a finger, the glass is a lens the pointer can
            // be off, so the query stays on the pointer and takes the [0, 0] that comes
            // back once it is off the solid.
            const [qx, qy] = p.parked || p.finger
              ? [hit.uv.x * p.w, (1 - hit.uv.y) * p.h]
              : tipScreenPoint(frame.current, eye.current)
            const [bx, by] = bendAt(qx, qy, frame.current, tune, eye.current)
            hit.uv.set((qx + bx) / p.w, 1 - (qy + by) / p.h)
          }
          intersects.push(hit)
        }
      },
    [],
  )

  // The pose changes every frame and must never rebuild the source. A park
  // toggle and a turned phone are rare and keep the same component in the same
  // position, so `typed` survives.
  const source = useMemo(() => <Pad parked={parked} layout={layout} />, [parked, layout])

  return (
    <div ref={sheet} className="crystal-page" data-parked={parked || undefined}>


      <SurfaceCanvas
        id={CRYSTAL_CANVAS_ID}
        softwareRendering="allow"
        pointerMode="surfaces"
        style={{ position: 'fixed', inset: 0 }}
        gl={{ alpha: true, antialias: false, depth: false }}
        dpr={[1, 2]}
        camera={{ fov: FOV, position: [0, 0, 1000] }}
        onCreated={(state) => {
          state.gl.setClearAlpha(0)
          window.__r3f = state
        }}
      >
        <PixelPerfect fov={FOV} />
        <CrystalSheet
          page={page}
          source={source}
          raycast={raycast}
          policy={policy}
          drive={drive}
          frame={frame}
          eye={eye}
        />
      </SurfaceCanvas>

      {/* After the canvas, because the sheet is the whole viewport: with
          `pointerMode="surfaces"` the canvas arms itself wherever a raycast
          finds scene geometry, and here that is everywhere. Chrome painted under it
          would be unreachable. */}
      <div className="crystal-chrome">
        <h2>crystal</h2>
        {layout === 'wide' ? (
          <p>
            The pointer is a solid lump of cut glass floating over the page, and
            the page under it is still a page. The clock runs, the keys take
            clicks, and the glass casts a shadow and a caustic onto both. What
            you see through the arrow has been displaced by up to 180 pixels, so
            where you click and where you look are two different places.
            This demo bends your click the same way the glass bends what you
            see, so the key you see under the tip is the key that answers.
          </p>
        ) : (
          <p>Drag to carry the glass. Tap a letter you see through it.</p>
        )}
        <label className="crystal-switch">
          <input
            type="checkbox"
            data-crystal-correct
            checked={corrected}
            onChange={(e) => setCorrected(e.target.checked)}
          />
          <span>press what you see through the glass</span>
        </label>
      </div>

      {showChrome && <CrystalTweaks parked={parked} onParked={setParked} />}
    </div>
  )
}
