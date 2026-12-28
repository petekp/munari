// Candidate 4 — the figure that comes apart and puts itself back together
// somewhere else.
//
// Click the figure and it stops being a figure: every few pixels becomes
// a loose grain, the grains swirl across the gap, and they settle into the
// empty slot on the other side as a figure again — real, ordinary DOM,
// selectable and focusable the moment it lands.
//
// The two slots hold DIFFERENT figures — a cold circle on the left, a
// warm triangle on the right, drawn in the same hand as the genie desk's
// icons — so what crosses the gap visibly becomes something else on the
// way. Each cloud carries its own colour toward the other figure's as it
// flies, which means at the middle of the crossing the two clouds are the
// same colour and the handoff between them has nothing to show.
//
// Two clouds, not one. A material can only reach the texture of the
// Surface it belongs to, so there is no single presenter that could hold
// both the figure it is leaving and the one it is becoming. The crossing is
// staged instead as two presenters overlapping in the middle: the origin's
// grains fly out and fade, the destination's grains fly in from where the
// origin was and sharpen. They share one path and one clock, and their two
// fades are exact complements, so the amount of figure on screen is constant
// through the whole crossing rather than dipping or doubling at the seam.
//
// The claim to check: the landing is not an animation that ENDS at the
// figure, it is the figure. Grain home positions are exactly where the DOM put
// them, so at t = 1 the cloud is bit-identical to the element underneath
// it and the swap back to page presentation has nothing to hide.

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import { Surface, useCaptureSupport, useSurfaceHandle, useSurfaceNodes } from '@petepetrash/munari'
import { buildCloud, grainSize, type CloudSpec } from './candidateCloud'
import { createCloudMaterial } from './candidateCloudNodes'
import {
  CANDIDATES_CANVAS_ID,
  PhaseDrive,
  easeInOutCubic,
  useNodeMaterial,
  usePhase,
  clientBoxOf,
  PlaceAtBox,
  type Phase,
  type ClientBox,
} from './candidateStage'
import { dissolveTuning } from './candidateTuning'

/** A figure's width and height, in px. A narrow phone's slots are smaller, and the figure takes their size. */
const FIGURE = 180
// Grain pitch, in px. 1.7px is a little under the figures' stroke width,
// so an outline survives as several grains rather than dissolving into
// one — which is what keeps the cloud readable as the figure it came from
// for the first third of the flight. 106×106 is 11,236 grains per cloud,
// 22,472 for the crossing, which a 2021 laptop draws in under 1ms.
const GRAINS = 106
const cloudSpec = (figure: number): CloudSpec => ({ width: figure, height: figure, cols: GRAINS, rows: GRAINS })

// The two figures' key colours, and what each cloud's grains travel toward.
const COLD = '#3f7fb8'
const WARM = '#c8663a'

function CloudMaterial({
  figure,
  phase,
  travel,
  reverse,
  flare,
}: {
  figure: number
  phase: React.RefObject<Phase>
  travel: number
  reverse: boolean
  /** The colour this cloud's grains pass through mid-flight. */
  flare: string
}) {
  const surface = useSurfaceNodes()
  const { material, values } = useNodeMaterial(
    () => createCloudMaterial(surface, grainSize(cloudSpec(figure)), new THREE.Vector2(1 / GRAINS, 1 / GRAINS)),
    [surface, figure],
  )
  useLayoutEffect(() => {
    values.travel.value.set(travel, 0, 0)
    values.reverse.value = reverse ? 1 : 0
    values.flare.value.set(flare)
  }, [values, travel, reverse, flare])

  useFrame(() => {
    const t = phase.current.t
    values.t.value = t
    values.swirl.value = dissolveTuning.swirl
    values.bulge.value = dissolveTuning.bulge
    values.twist.value = dissolveTuning.twist
    values.stagger.value = dissolveTuning.stagger
    values.spark.value = dissolveTuning.spark
    values.flareGain.value = dissolveTuning.flareGain
    // Exact complements. The earlier pair overlapped by eyeball and left a
    // window near t = 0.5 where both clouds were near-opaque, which is what
    // made the landing look like a cut. One weight, used both ways, cannot
    // have that window.
    const w = easeInOutCubic(Math.min(1, Math.max(0, (t - 0.26) / 0.48)))
    values.fade.value = reverse ? w : 1 - w
  })

  return <primitive object={material} attach="material" />
}

function CloudGeometry({ figure }: { figure: number }) {
  const geometry = useMemo(() => buildCloud(cloudSpec(figure)), [figure])
  useEffect(() => () => geometry.dispose(), [geometry])
  return <primitive object={geometry} attach="geometry" />
}

type Slot = 'left' | 'right'

export function CandidateDissolve() {
  const [slot, setSlot] = useState<Slot>('left')
  const [flying, setFlying] = useState(false)
  const [figure, setFigure] = useState(FIGURE)
  const [edits, setEdits] = useState(0)
  const supported = useCaptureSupport()
  const surface = useSurfaceHandle('dissolve')
  const transitionFrom = useRef<Slot>('left')
  const phase = usePhase()
  const runId = useRef(0)
  const holders = useRef<Record<Slot, HTMLDivElement | null>>({ left: null, right: null })
  const [boxes, setBoxes] = useState<Record<Slot, ClientBox | null>>({ left: null, right: null })

  // Both presenters are placed manually, so both need a pose. Measured from
  // the slots themselves: the layout centers them and the gap the cloud
  // crosses is whatever the viewport made it, not a number written here.
  useLayoutEffect(() => {
    const measure = () => {
      setFigure(holders.current.left?.offsetWidth || FIGURE)
      setBoxes({ left: clientBoxOf(holders.current.left), right: clientBoxOf(holders.current.right) })
    }
    void document.fonts.ready.then(measure)
    measure()
    window.addEventListener('resize', measure)
    return () => window.removeEventListener('resize', measure)
  }, [])

  const send = useCallback(() => {
    if (flying) return
    if (!supported) { setSlot(current => current === 'left' ? 'right' : 'left'); return }
    transitionFrom.current = slot
    runId.current += 1
    phase.current.t = 0
    phase.current.running = true
    setFlying(true)
  }, [flying, phase, slot, supported])

  const land = useCallback(() => {
    setSlot((s) => (s === 'left' ? 'right' : 'left'))
    setFlying(false)
    // The destination becomes page DOM; the origin gives its pixels back to
    // a slot that is now empty, which is why its own view goes home too.
  }, [])

  const bump = (e: React.MouseEvent) => {
    e.stopPropagation()
    setEdits((n) => n + 1)
  }

  // One figure per slot, not one figure that moves. The left is a cold
  // circle and the right a warm triangle, so the crossing has something to
  // be about. Geometry is the genie desk's own: circle r 8.8 and the
  // round-joined triangle, in a 20-unit viewBox.
  const cards = {
    left: (
      <article className="cand-shape cand-shape--cold" style={{ width: figure, height: figure }}>
        <svg viewBox="0 0 20 20" aria-hidden>
          <circle className="cand-shape__base" cx="10" cy="10" r="8.8" />
          <circle className="cand-shape__line" cx="10" cy="10" r="8.8" />
        </svg>
        <footer>
          <button type="button" onClick={bump}>
            cerchio · {edits}
          </button>
        </footer>
      </article>
    ),
    right: (
      <article className="cand-shape cand-shape--warm" style={{ width: figure, height: figure }}>
        <svg viewBox="0 0 20 20" aria-hidden>
          <path className="cand-shape__base" d="M10 0.9 L19.2 18.6 L0.8 18.6 Z" />
          <path className="cand-shape__line" d="M10 0.9 L19.2 18.6 L0.8 18.6 Z" />
        </svg>
        <footer>
          <button type="button" onClick={bump}>
            triangolo · {edits}
          </button>
        </footer>
      </article>
    ),
  }

  // Origin → destination, in world px. Zero until both slots are measured,
  // which is also the condition the meshes are gated on.
  const gap = boxes.left && boxes.right ? boxes.right.left + boxes.right.width / 2 - (boxes.left.left + boxes.left.width / 2) : 0
  const travel = transitionFrom.current === 'left' ? gap : -gap

  return (
    <div className="cand-page cand-page--center">
      <Surface.Root surface={surface} canvasId={CANDIDATES_CANVAS_ID} inScene={flying}>
      <div className="cand-slots">
        {(['left', 'right'] as const).map((side) => {
          const holds = slot === side
          // Empty from the moment the figure leaves until it lands. The empty
          // state paints under the figure and the cloud, which cover it at
          // both ends of the flight, so it never shows at a handoff.
          const showsFigure = holds && !flying
          const isOrigin = transitionFrom.current === side
          const box = boxes[side]
          const card = cards[side]
          // While a flight is running BOTH slots carry a presenter: the one
          // the figure is leaving and the one it is arriving at.
          return (
            <div
              key={side}
              ref={(el) => {
                holders.current[side] = el
              }}
              className="cand-slot"
            >
              {!showsFigure && <div className="cand-slot__empty">drop</div>}
              <Surface.HTML part={side} hidden={!holds} size={[figure, figure]}>
                    <div
                      className="cand-slot__hit"
                      onClick={showsFigure ? send : undefined}
                      role={showsFigure ? 'button' : undefined}
                      tabIndex={showsFigure ? 0 : undefined}
                      onKeyDown={(e) => {
                        if (showsFigure && (e.key === 'Enter' || e.key === ' ')) send()
                      }}
                    >
                      {card}
                    </div>
              </Surface.HTML>
                  {box && (
                    <Surface.Mesh part={side}
                      key={runId.current}
                      placement="manual"
                      frustumCulled={false}
                      pointerEvents="none"
                      geometry={<CloudGeometry figure={figure} />}
                      material={
                        <CloudMaterial
                          figure={figure}
                          phase={phase}
                          travel={isOrigin ? travel : -travel}
                          reverse={!isOrigin}
                          flare={side === 'left' ? WARM : COLD}
                        />
                      }
                    >
                      <PlaceAtBox box={box} />
                      {/* One clock for both clouds, hung on the origin so a
                          second `PhaseDrive` cannot double-advance it. */}
                      {isOrigin && (
                        <PhaseDrive phase={phase} durationMs={dissolveTuning.flightMs} onDone={land} />
                      )}
                    </Surface.Mesh>
                  )}
            </div>
          )
        })}
      </div>
      </Surface.Root>
      <p className="cand-hint">
        Press the figure. It comes apart into its own pixels, changes colour
        on the way across, and resolves back to full resolution on the other
        side — the counter keeps counting.
      </p>
    </div>
  )
}
