// The refraction scene — one sheet of glass showing two live documents at
// once on `@petepetrash/munari/gpu` (`zero Three.js`), the second one seen only
// through the first and landing back on selectable page DOM at `t = 1`.

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  Surface,
  SurfaceCanvas,
  createDynamicManifestDriver,
  createGpuDataTexture,
  requestGpuFrame,
  type SurfaceFrameContext,
  type SurfacePresentation,
  type SurfaceStatus,
  type SurfaceTexture,
} from '@petepetrash/munari/gpu'
import { useLatest } from '../../lib/useLatest'
import { showChrome } from '../../bareMode'
import { RefractionTweaks } from './RefractionTweaks'
import { buildRefractionCpuField, type RefractionFormKind } from './refractionCpuField'
import { refractionStage, springEase } from './refractionLaw'
import { refractionSheetManifest } from './refraction.material.gen'
import {
  refractionTuning as tune,
  STAGE_H,
  STAGE_W,
} from './refractionTuning'
import './refraction.css'

const FOV = 42
const CANVAS_ID = 'refraction'
const EPOCH = performance.now()

function useTenthSecond(): string {
  const [, bump] = useState(0)
  useEffect(() => {
    const id = setInterval(() => bump((n) => n + 1), 100)
    return () => clearInterval(id)
  }, [])
  return ((performance.now() - EPOCH) / 1000).toFixed(1)
}

const FORMS: readonly { id: RefractionFormKind; label: string }[] = [
  { id: 'square', label: 'quadrato' },
  { id: 'circle', label: 'cerchio' },
  { id: 'grid', label: 'griglia' },
]

function Figure({ form }: { form: RefractionFormKind }) {
  if (form === 'grid') {
    return (
      <div className="refraction-grid">
        {Array.from({ length: 9 }, (_, i) => (
          <div key={i} data-on={i % 2 === 0 || undefined} />
        ))}
      </div>
    )
  }
  return <div className="refraction-form" data-form={form} />
}

function Doc({
  mark,
  eyebrow,
  title,
  columns,
  form,
  folio,
  controls,
}: {
  mark: string
  eyebrow: string
  title: string
  columns: readonly [string, string]
  form: RefractionFormKind
  folio: string
  controls?: React.ReactNode
}) {
  const tick = useTenthSecond()
  return (
    <div className="refraction-doc" data-doc={mark} style={{ width: STAGE_W, height: STAGE_H }}>
      <div className="refraction-eyebrow">
        <b>{mark}</b>
        <span>{eyebrow}</span>
      </div>
      <h3 className="refraction-title">{title}</h3>
      <div className="refraction-rule" />
      <div className="refraction-body">
        <p className="refraction-col">{columns[0]}</p>
        <p className="refraction-col">{columns[1]}</p>
        <div className="refraction-figure">
          <Figure form={form} />
        </div>
      </div>
      {controls}
      <div className="refraction-foot">
        <span className="refraction-folio">{folio}</span>
        <span className="refraction-tick">
          <i>live</i>
          {tick}s
        </span>
      </div>
    </div>
  )
}

const SQUARE_COLUMNS = [
  'Il quadrato non esiste in natura. È una forma che l’uomo ha costruito, ' +
    'e per questo la riconosce subito come un segno: quattro lati uguali, ' +
    'quattro angoli retti, nessuna direzione preferita.',
  'Ruotato di quarantacinque gradi diventa un rombo e cambia nome, pur ' +
    'restando lo stesso oggetto. La percezione non misura: giudica.',
] as const

const CIRCLE_COLUMNS = [
  'Il cerchio è invece dappertutto: il sole, la pupilla, l’onda che si ' +
    'allarga nell’acqua. Non ha lati da contare e non ha un verso in cui ' +
    'stare, perché ogni sua rotazione lo lascia identico a se stesso.',
  'Dove il quadrato dichiara una costruzione, il cerchio dichiara un ' +
    'movimento. È la forma che si ottiene quando nulla ferma il compasso.',
] as const

export function RefractionApp() {
  const [t, setT] = useState(0)
  const [running, setRunning] = useState(false)
  const [form, setForm] = useState<RefractionFormKind>('square')
  const holderRef = useRef<HTMLDivElement>(null)
  // Written with every setT, so the frame and the next crossing read the
  // value a handler set before React renders it.
  const tRef = useRef(0)
  const runningRef = useLatest(running)
  // Where the running crossing is headed, fixed at its first frame, so a
  // crossing restarted mid-way after the scene clock pauses keeps its way.
  const crossingTo = useRef<0 | 1 | null>(null)

  const landed: 'leaving' | 'arriving' | null =
    running ? null : t === 0 ? 'leaving' : t === 1 ? 'arriving' : null
  const lifted = landed === null
  const [presentation, setPresentation] = useState<SurfacePresentation>('page')
  const [sceneRefused, setSceneRefused] = useState(false)
  const onStatusChange = useCallback((status: SurfaceStatus) => {
    setSceneRefused(!status.supported)
  }, [])
  // The crossing starts from the page's pixels: its clock waits until the
  // scene presents, or until the scene is refused.
  const clockRuns = presentation === 'scene' || sceneRefused
  // The page shows the document the crossing last landed on. Each Surface
  // keeps its own page until the scene draws it, so the swap needs no timing
  // here.
  const [pageSide, setPageSide] = useState<'leaving' | 'arriving'>('leaving')
  if (landed !== null && landed !== pageSide) setPageSide(landed)
  const arrivingOnPage = pageSide === 'arriving'

  const spreadSizeRef = useRef<readonly [number, number]>([11, 8])

  const inkTex = useMemo(() => createGpuDataTexture('rgba8unorm'), [])
  const spreadTex = useMemo(() => createGpuDataTexture('rgba8unorm'), [])

  useEffect(
    () => () => {
      inkTex.dispose()
      spreadTex.dispose()
    },
    [inkTex, spreadTex],
  )

  // The arriving document is a Surface drawn nowhere in the scene: the
  // sheet's material samples its capture, and that draw presents it.
  const arrivingTexture = useRef<SurfaceTexture>(null)

  const rebuildField = useCallback(() => {
    const docEl = holderRef.current?.querySelector<HTMLElement>('.refraction-doc[data-doc="I"]') ?? null
    const field = buildRefractionCpuField({
      stageW: STAGE_W,
      stageH: STAGE_H,
      fieldPx: tune.fieldPx,
      spreadPx: tune.spreadPx,
      spreadReachPx: tune.spreadReachPx,
      apertureFloor: tune.apertureFloor,
      apertureCeil: tune.apertureCeil,
      apertureDetail: tune.apertureDetail,
      form,
      docEl,
    })
    spreadSizeRef.current = [field.spreadWidth, field.spreadHeight]
    inkTex.update(field.inkWidth, field.inkHeight, field.inkRgba)
    spreadTex.update(field.spreadWidth, field.spreadHeight, field.spreadHollowRgba)
  }, [form, inkTex, spreadTex])

  useLayoutEffect(() => {
    rebuildField()
    requestGpuFrame(CANVAS_ID)
  }, [rebuildField, lifted])

  const driver = useMemo(
    () =>
      createDynamicManifestDriver(refractionSheetManifest, [
        {
          kind: 'surface-texture',
          textureBinding: 2,
          samplerBinding: 1,
          filter: 'linear',
          texture: arrivingTexture,
          boxUniform: 'incomingBox',
        },
        {
          textureBinding: 4,
          samplerBinding: 3,
          filter: 'linear',
          getView: (r) => inkTex.getView(r),
        },
        {
          textureBinding: 5,
          filter: 'linear',
          getView: (r) => spreadTex.getView(r),
        },
      ]),
    [inkTex, spreadTex],
  )

  useEffect(() => {
    if (!running) {
      crossingTo.current = null
      return
    }
    if (!clockRuns) {
      requestGpuFrame(CANVAS_ID)
      return
    }
    const from = tRef.current
    const to = (crossingTo.current ??= from < 0.5 ? 1 : 0)
    const span = tune.crossingMs * Math.abs(to - from)
    const start = performance.now()
    let raf = 0
    const step = () => {
      const p = span <= 0 ? 1 : Math.min(1, (performance.now() - start) / span)
      const nextT = from + (to - from) * springEase(p, tune.crossingSpring)
      tRef.current = nextT
      setT(nextT)
      requestGpuFrame(CANVAS_ID)
      if (p < 1) raf = requestAnimationFrame(step)
      else setRunning(false)
    }
    raf = requestAnimationFrame(step)
    return () => cancelAnimationFrame(raf)
  }, [running, clockRuns])

  const onScrub = useCallback((nextT: number) => {
    tRef.current = nextT
    setT(nextT)
    requestGpuFrame(CANVAS_ID)
  }, [])

  const onTweakChange = useCallback(() => {
    rebuildField()
    requestGpuFrame(CANVAS_ID)
  }, [rebuildField])

  const onFrame = useCallback(
    (ctx: SurfaceFrameContext): boolean => {
      const stage = refractionStage(tRef.current, tune)
      const [sw, sh] = spreadSizeRef.current
      driver.writeUniforms(ctx.material, {
        crossing: [stage.relief, stage.transmission, stage.zoom, tune.frontRounding],
        apertureA: [
          arrivingTexture.current?.ready() ? 1 : 0,
          tune.dispersion,
          tune.apertureFloor,
          tune.apertureCeil,
        ],
        apertureB: [tune.apertureInk, tune.apertureGamma, tune.apertureOvershoot, tune.apertureEdgePx],
        dropA: [tune.bendTaperPx, tune.rimPx, tune.heightPx, tune.ior],
        roomA: [tune.refractPx, tune.reflect, tune.roomBand, tune.roomWidth],
        roomB: [tune.rim, tune.rimPow, tune.mirrorFalloff, 0],
        texels: [1 / STAGE_W, 1 / STAGE_H, 1 / Math.max(1, sw), 1 / Math.max(1, sh)],
      })
      return runningRef.current
    },
    [driver, runningRef],
  )

  const leaving = useMemo(
    () => (
      <Doc
        mark="I"
        eyebrow="scoperta"
        title="Il quadrato"
        columns={SQUARE_COLUMNS}
        form={form}
        folio="munari — 1960"
        controls={
          <div className="refraction-forms">
            {FORMS.map((f) => (
              <button
                key={f.id}
                type="button"
                className="refraction-formbtn"
                data-on={form === f.id || undefined}
                onClick={() => setForm(f.id)}
              >
                {f.label}
              </button>
            ))}
          </div>
        }
      />
    ),
    [form],
  )

  const arriving = useMemo(
    () => (
      <Doc
        mark="II"
        eyebrow="scoperta"
        title="Il cerchio"
        columns={CIRCLE_COLUMNS}
        form="circle"
        folio="munari — 1964"
      />
    ),
    [],
  )

  return (
    <div className="refraction-page">

      <div className="refraction-stage">
        <div className="refraction-caption">
          <h2>refraction</h2>
          <p>
            Two documents, one sheet. A drop of glass spreads out of the
            leaving page&rsquo;s own ink, and the page you are arriving at is
            what you see inside it — bent at the meniscus, straight through
            the middle. While the drop is open the arriving page is drawn
            nowhere: no mesh, no DOM presenter, and the shader reads its
            texture by handle. Land the crossing and it becomes ordinary DOM
            you can select. Park the scrub anywhere in between and both
            clocks keep running, because both captures are still live
            layouts.
          </p>
          <div className="refraction-drive">
            <div className="refraction-row">
              <span className="refraction-label">scrub</span>
              <input
                className="refraction-scrub"
                type="range"
                min={0}
                max={1}
                step={0.001}
                value={t}
                disabled={running}
                onChange={(e) => onScrub(Number(e.target.value))}
                aria-label="crossing position"
              />
              <span className="refraction-readout">{t.toFixed(2)}</span>
            </div>
            <div className="refraction-row">
              <span className="refraction-label">run</span>
              <button
                type="button"
                className="refraction-cross"
                disabled={running}
                onClick={() => setRunning(true)}
              >
                {t < 0.5 ? 'cross' : 'return'}
              </button>
            </div>
          </div>
        </div>

        <div ref={holderRef} className="refraction-holder" style={{ width: STAGE_W, height: STAGE_H }}>
          <div
            style={{
              position: 'absolute',
              inset: 0,
              visibility: arrivingOnPage ? 'hidden' : 'visible',
              pointerEvents: arrivingOnPage ? 'none' : 'auto',
            }}
          >
            <Surface
              canvasId={CANVAS_ID}
              size={[STAGE_W, STAGE_H]}
              inScene={lifted}
              refresh={lifted ? 'live' : 'manual'}
              materialFactory={driver.factory}
              onFrame={onFrame}
              onPresentationChange={setPresentation}
              onStatusChange={onStatusChange}
            >
              {leaving}
            </Surface>
          </div>
          <div
            className="refraction-arriving-host"
            style={{
              position: 'absolute',
              inset: 0,
              visibility: arrivingOnPage ? 'visible' : 'hidden',
              pointerEvents: arrivingOnPage ? 'auto' : 'none',
            }}
          >
            <Surface
              canvasId={CANVAS_ID}
              size={[STAGE_W, STAGE_H]}
              inScene={lifted}
              refresh={lifted ? 'live' : 'manual'}
              drawInScene={false}
              textureRef={arrivingTexture}
            >
              {arriving}
            </Surface>
          </div>
        </div>
      </div>

      <SurfaceCanvas
        softwareRendering="allow"
        id={CANVAS_ID}
        pointerMode="surfaces"
        frameloop="demand"
        fov={FOV}
        style={{ position: 'fixed', inset: 0, pointerEvents: 'none' }}
      />

      {showChrome && <RefractionTweaks onChange={onTweakChange} />}
    </div>
  )
}
