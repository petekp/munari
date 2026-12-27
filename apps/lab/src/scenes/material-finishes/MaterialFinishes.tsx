// Material finishes prototype — physical finishes on Surfaces holding
// real UI cards, each with its text lit with the body or laid over it unlit,
// under a choice of studio light rigs, flat or tilting toward the pointer
// (?scene=material-finishes&finish=<id>&text=lit|unlit
// &light=softbox|point&tilt=none|pointer&follow=drag|pointer
// &renderer=gpu|three&panel=none|still|pointer). `color` starts the finish at
// another body color and `environment` the room at another brightness. With
// &compare=<family id> the page shows the presets of one material side by
// side instead.
//
// A flat card
// under an orthographic view shows a coat, sheen or anisotropic highlight as
// one even tint, so the key light stands a few hundred CSS px over the
// cards, dragged or swept across them under a perspective camera. The
// finish, lights and environments are the library's: each card's Root takes
// the live finish, and the canvas takes the studio as `lighting`. With
// follow=pointer the key is a createSurfaceLight handle made with
// `follow: 'pointer'`, so the light moves with the mouse and no React render
// runs; under reduced motion it rests where the dragged light stood.

import { lazy, Suspense, useEffect, useMemo, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from 'react'
import { SurfaceCanvas, supportsCapture, type SurfaceFinish, type SurfaceLighting } from '@petepetrash/munari/gpu'
import { Button, Select, Status, Tag } from '../../components/system'
import { useReadyAfterFonts } from '../../components/siteOpening'
import { showChrome } from '../../bareMode'
import { sceneUrl } from '../../captureMode'
import { MaterialFinishesCompare } from './MaterialFinishesCompare'
import { MaterialFinishesGlass } from './MaterialFinishesGlass'
import { familyOf, familyOfFinish } from './materialFinishesFamilies'
import { MaterialFinishesLightHandle } from './MaterialFinishesLightHandle'
import { usePointerTracker } from './materialFinishesPointerTilt'
import { FinishCard } from './MaterialFinishesSurface'
import { MaterialFinishesTweaks } from './MaterialFinishesTweaks'
import { materialTextStyle, resolveMaterialTextTheme } from './materialFinishesThemes'
import {
  applyFinish,
  FINISH_ORDER,
  isFinishId,
  isLightRig,
  LIGHT_RIGS,
  lightingOf,
  liveFinish,
  moveKeyLight,
  placeKey,
  setLiveFinish,
  startStudio,
  studio,
  subscribeFinishTuning,
  tuningVersion,
  type CardRenderer,
  type CardTilt,
  type FinishId,
  type LightRig,
  type PanelMode,
  type TextLighting,
} from './materialFinishesTuning'
import './materialFinishes.css'

// One sweep crosses the cards in this many ms, slow enough to watch a
// highlight travel.
const SWEEP_MS = 3600

interface SceneParams {
  readonly finish: FinishId
  readonly text: TextLighting
  readonly light: LightRig
  readonly tilt: CardTilt
  readonly follow: KeyFollow
  readonly renderer: CardRenderer
  readonly panel: PanelMode
}

/** Whether the key stays where it is dragged or follows the pointer. */
type KeyFollow = 'drag' | 'pointer'

type PillOptions<T extends string> = readonly (readonly [T, string])[]

const FINISH_OPTIONS = FINISH_ORDER.map(item => [item.id, item.label] as const)
const TEXT_PILLS: PillOptions<TextLighting> = [['unlit', 'Unlit text'], ['lit', 'Lit text']]
const RIG_PILLS: PillOptions<LightRig> = LIGHT_RIGS.map((item) => [item.id, item.label] as const)
const TILT_PILLS: PillOptions<CardTilt> = [['none', 'Flat'], ['pointer', 'Tilt to pointer']]
const RENDERER_PILLS: PillOptions<CardRenderer> = [['gpu', 'WebGPU'], ['three', 'Three.js']]
const PANEL_PILLS: PillOptions<PanelMode> = [['none', 'No panel'], ['still', 'Panel'], ['pointer', 'Panel follows pointer']]
const FOLLOW_PILLS: PillOptions<KeyFollow> = [['drag', 'Drag light'], ['pointer', 'Light follows pointer']]

interface PillsProps<T extends string> {
  readonly label: string
  readonly value: T
  readonly options: PillOptions<T>
  readonly onSelect: (next: T) => void
}

function Pills<T extends string>({ label, value, options, onSelect }: PillsProps<T>) {
  return (
    <div className="mf-pills" role="group" aria-label={label}>
      {options.map(([id, text]) => (
        <Button key={id} compact variant={value === id ? 'solid' : 'outline'} aria-pressed={value === id} onClick={() => onSelect(id)}>
          {text}
        </Button>
      ))}
    </div>
  )
}

interface TiltPillsProps {
  readonly renderer: CardRenderer
  readonly value: CardTilt
  readonly onSelect: (next: CardTilt) => void
}

function TiltPills({ renderer, value, onSelect }: TiltPillsProps) {
  return renderer === 'gpu' ? <Pills label="Tilt" value={value} options={TILT_PILLS} onSelect={onSelect} /> : null
}

interface FinishHeaderProps {
  readonly compact: boolean
  readonly finish: FinishId
  readonly selectFinish: (id: FinishId) => void
  readonly choices: ReactNode
  readonly actions: ReactNode
}

function FinishHeader({ compact, finish, selectFinish, choices, actions }: FinishHeaderProps) {
  return (
    <header className="mf-header">
      <a href={sceneUrl('home')} className="mf-wordmark">
        munari <span className="mf-wordmark-note">· material finishes</span>
      </a>
      {compact ? (
        <>
          <label className="mf-finish-field">
            Finish
            <Select value={finish} options={FINISH_OPTIONS} onChange={event => {
              const next = event.currentTarget.value
              if (isFinishId(next)) selectFinish(next)
            }} />
          </label>
          <details className="mf-view-options">
            <summary>Light &amp; view</summary>
            <div className="mf-view-choices">{choices}{actions}</div>
          </details>
        </>
      ) : (
        <>
          <nav className="mf-pills" aria-label="Finish">
            {FINISH_ORDER.map((item) => (
              <Button key={item.id} compact variant={finish === item.id ? 'solid' : 'outline'} aria-pressed={finish === item.id} onClick={() => selectFinish(item.id)}>
                {item.label}
              </Button>
            ))}
          </nav>
          {choices}
        </>
      )}
    </header>
  )
}

const ThreeStage = lazy(() => import('./MaterialFinishesThree').then((module) => ({ default: module.ThreeStage })))

/** The page's starting body color and room brightness, when its address names them. */
function applyStartParams(): void {
  const params = new URLSearchParams(window.location.search)
  const color = params.get('color')
  if (color && /^[0-9a-f]{6}$/i.test(color)) setLiveFinish({ ...liveFinish(), color: `#${color}` })
  const environment = Number.parseFloat(params.get('environment') ?? '')
  if (Number.isFinite(environment)) studio.environmentIntensity = environment
}

function readPanel(value: string | null): PanelMode {
  return value === 'still' || value === 'pointer' ? value : 'none'
}

function readParams(): SceneParams {
  const params = new URLSearchParams(window.location.search)
  const finish = params.get('finish')
  const light = params.get('light')
  return {
    finish: isFinishId(finish) ? finish : 'lacquer-crimson',
    text: params.get('text') === 'lit' ? 'lit' : 'unlit',
    light: isLightRig(light) ? light : 'softbox',
    tilt: params.get('tilt') === 'pointer' ? 'pointer' : 'none',
    follow: params.get('follow') === 'pointer' ? 'pointer' : 'drag',
    renderer: params.get('renderer') === 'three' ? 'three' : 'gpu',
    panel: readPanel(params.get('panel')),
  }
}

function writeParams({ finish, text, light, tilt, follow, renderer, panel }: SceneParams): void {
  const params = new URLSearchParams(window.location.search)
  params.set('scene', 'material-finishes')
  params.set('finish', finish)
  params.set('text', text)
  params.set('light', light)
  params.set('tilt', tilt)
  params.set('follow', follow)
  params.set('renderer', renderer)
  params.set('panel', panel)
  window.history.replaceState(null, '', `?${params.toString()}`)
}

function compareUrl(family: string, text: TextLighting, light: LightRig): string {
  return `?${new URLSearchParams({ scene: 'material-finishes', compare: family, text, light })}`
}

interface CardsProps {
  readonly canvasId: string
  readonly inScene: boolean
  readonly finish: SurfaceFinish
  readonly finishId: FinishId
  readonly renderer: CardRenderer
  readonly tilt: CardTilt
  readonly style: CSSProperties
}

function Cards({ canvasId, inScene, finish, finishId, renderer, tilt, style }: CardsProps) {
  const [bag, setBag] = useState(0)
  const [name, setName] = useState('Morning take, room 2')
  const [saved, setSaved] = useState<string | null>(null)
  const [gain, setGain] = useState<'low' | 'mid' | 'high'>('mid')
  // Every card on this page wears the live finish and matches its text theme.
  const card = { canvasId, inScene, finish, finishId, renderer, tilt, style }

  return (
    <main className="mf-cards">
      <FinishCard {...card} className="mf-product">
        <p className="mf-label">Field recorder</p>
        <h2 className="mf-title">FR-2 Portable</h2>
        <p className="mf-body">
          Two balanced inputs, 32-bit float capture and a case that survives the bag. Small type stays legible at 12 px.
        </p>
        <p className="mf-fine">Ships in 3–5 days · 2-year warranty</p>
        <div className="mf-row">
          <span className="mf-price">$649</span>
          <button type="button" className="mf-button mf-button--solid" onClick={() => setBag((n) => n + 1)}>
            {bag === 0 ? 'Add to bag' : `In bag: ${bag}`}
          </button>
        </div>
      </FinishCard>

      <FinishCard {...card} className="mf-form">
        <label className="mf-label" htmlFor="mf-session-name">Session name</label>
        <input
          id="mf-session-name"
          className="mf-input"
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
        <div className="mf-row">
          <span className="mf-fine" data-testid="mf-saved">{saved === null ? 'Not saved' : `Saved “${saved}”`}</span>
          <button type="button" className="mf-button" onClick={() => setSaved(name)}>Save</button>
        </div>
      </FinishCard>

      <FinishCard {...card} className="mf-control">
        <p className="mf-label">Input gain</p>
        <div className="mf-segments" role="group" aria-label="Input gain">
          {(['low', 'mid', 'high'] as const).map((level) => (
            <button
              key={level}
              type="button"
              className="mf-segment"
              aria-pressed={gain === level}
              onClick={() => setGain(level)}
            >
              {level}
            </button>
          ))}
        </div>
        <p className="mf-readout">{gain === 'low' ? '−12 dB' : gain === 'mid' ? '0 dB' : '+12 dB'}</p>
      </FinishCard>
    </main>
  )
}

export function MaterialFinishesApp({ onReady }: { readonly onReady?: () => void }) {
  const [compare] = useState(() => new URLSearchParams(window.location.search).get('compare'))
  if (compare === 'glass') return <MaterialFinishesGlass onReady={onReady} />
  const family = familyOf(compare)
  if (family) return <MaterialFinishesCompare family={family} onReady={onReady} />
  return <MaterialFinishesScene onReady={onReady} />
}

interface StageProps {
  readonly canvasId: string
  /** Null draws the page's own HTML. */
  readonly renderer: CardRenderer | null
  readonly lighting: SurfaceLighting
  readonly children: ReactNode
}

function Stage({ canvasId, renderer, lighting, children }: StageProps) {
  if (renderer === null) return children
  if (renderer === 'three') return <Suspense><ThreeStage canvasId={canvasId} lighting={lighting}>{children}</ThreeStage></Suspense>
  return (
    <SurfaceCanvas softwareRendering="allow" id={canvasId} pointerMode="surfaces" frameloop="demand" style={{ minHeight: '100%', display: 'grid' }} lighting={lighting}>
      {children}
    </SurfaceCanvas>
  )
}

const CANVAS_ID = 'material-finishes'
const COMPACT_WIDTH = '(width < 48rem)'

function isCompact() {
  return showChrome && window.matchMedia(COMPACT_WIDTH).matches
}

function subscribeWidth(onChange: () => void) {
  const query = window.matchMedia(COMPACT_WIDTH)
  query.addEventListener('change', onChange)
  return () => query.removeEventListener('change', onChange)
}

function MaterialFinishesScene({ onReady }: { readonly onReady?: () => void }) {
  const compact = useSyncExternalStore(subscribeWidth, isCompact)
  const [supported] = useState(() => supportsCapture())
  const canvasId = CANVAS_ID
  const initial = useState(() => {
    const params = readParams()
    // Before the first render, so the light handle draws at the start.
    startStudio(params.light)
    applyFinish(params.finish)
    applyStartParams()
    return params
  })[0]
  const [finish, setFinish] = useState<FinishId>(initial.finish)
  const [text, setText] = useState<TextLighting>(initial.text)
  const [rig, setRig] = useState<LightRig>(initial.light)
  const [tilt, setTilt] = useState<CardTilt>(initial.tilt)
  const [follow, setFollow] = useState<KeyFollow>(initial.follow)
  const [renderer, setRenderer] = useState<CardRenderer>(initial.renderer)
  const [panel, setPanel] = useState<PanelMode>(initial.panel)
  const followsPointer = follow === 'pointer'
  const [inScene, setInScene] = useState(true)
  const [sweeping, setSweeping] = useState(false)

  useSyncExternalStore(subscribeFinishTuning, tuningVersion)
  const live = liveFinish()
  const worn = useMemo(() => ({ ...live, text }), [live, text])
  // Read each render: a tweak to the rim or the environment re-renders the page.
  const lighting = lightingOf(followsPointer, panel)

  // The key keeps its place in the viewport when the window resizes.
  useEffect(() => {
    const resize = () => placeKey(rig)
    window.addEventListener('resize', resize, { passive: true })
    return () => window.removeEventListener('resize', resize)
  }, [rig])

  useReadyAfterFonts(onReady)

  useEffect(() => {
    if (!sweeping) return
    const start = performance.now()
    let frame = requestAnimationFrame(function step(now) {
      const t = ((now - start) % SWEEP_MS) / SWEEP_MS
      // A cosine ease out and back, so the light dwells at each end.
      moveKeyLight(0.08 + 0.84 * (0.5 - 0.5 * Math.cos(t * 2 * Math.PI)), studio.keyY)
      frame = requestAnimationFrame(step)
    })
    return () => cancelAnimationFrame(frame)
  }, [sweeping])

  const current: SceneParams = { finish, text, light: rig, tilt, follow, renderer, panel }
  const selectFinish = (next: FinishId) => {
    setFinish(next)
    applyFinish(next)
    writeParams({ ...current, finish: next })
  }
  const selectText = (next: TextLighting) => {
    setText(next)
    writeParams({ ...current, text: next })
  }
  const selectRig = (next: LightRig) => {
    setRig(next)
    placeKey(next)
    writeParams({ ...current, light: next })
  }
  const selectTilt = (next: CardTilt) => {
    setTilt(next)
    writeParams({ ...current, tilt: next })
  }
  const selectFollow = (next: KeyFollow) => {
    setFollow(next)
    // Both handles rest where the dragged light stands.
    placeKey(rig)
    if (next === 'pointer') setSweeping(false)
    writeParams({ ...current, follow: next })
  }

  const selectRenderer = (next: CardRenderer) => {
    setRenderer(next)
    writeParams({ ...current, renderer: next })
  }
  const selectPanel = (next: PanelMode) => {
    setPanel(next)
    writeParams({ ...current, panel: next })
  }

  const showsScene = supported && inScene
  const family = familyOfFinish(finish)
  const cardThemeStyle = useMemo(
    () => materialTextStyle(resolveMaterialTextTheme(finish, live.color)),
    [finish, live.color],
  )
  usePointerTracker(canvasId, supported && tilt === 'pointer')

  const choices = (
    <>
      <Pills label="Text lighting" value={text} options={TEXT_PILLS} onSelect={selectText} />
      <Pills label="Light" value={rig} options={RIG_PILLS} onSelect={selectRig} />
      <TiltPills renderer={renderer} value={tilt} onSelect={selectTilt} />
      <Pills label="Key light" value={follow} options={FOLLOW_PILLS} onSelect={selectFollow} />
      <Pills label="Reflected panel" value={panel} options={PANEL_PILLS} onSelect={selectPanel} />
      <Pills label="Renderer" value={renderer} options={RENDERER_PILLS} onSelect={selectRenderer} />
    </>
  )
  const actions = (
    <>
      {family && (
        <a className="mf-compare-link" href={compareUrl(family.id, text, rig)}>
          Compare {family.label.toLowerCase()} presets
        </a>
      )}
      <Button compact variant={sweeping ? 'solid' : 'outline'} aria-pressed={sweeping} disabled={!showsScene || followsPointer} onClick={() => setSweeping((on) => !on)}>
        {sweeping ? 'Stop sweep' : 'Sweep light'}
      </Button>
      <Button compact variant="outline" disabled={!supported} onClick={() => setInScene((on) => !on)}>
        {inScene ? 'Show page HTML' : 'Show finish'}
      </Button>
      <Status status={showsScene ? 'live' : 'fallback'}>{showsScene ? 'Finish on Surfaces' : 'Page HTML'}</Status>
      <Tag>{followsPointer ? 'Move the pointer' : 'Drag the light'}</Tag>
    </>
  )
  const cards = (
    <Cards canvasId={canvasId} inScene={showsScene} finish={worn} finishId={finish} renderer={renderer} tilt={tilt} style={cardThemeStyle} />
  )

  return (
    <div className="mf-page" data-compact={compact || undefined} data-bare={!showChrome || undefined} data-finish={finish} data-text={text}>
      {showChrome && (
        <FinishHeader compact={compact} finish={finish} selectFinish={selectFinish} choices={choices} actions={actions} />
      )}

      <div className="mf-stage">
        <Stage canvasId={canvasId} renderer={supported ? renderer : null} lighting={lighting}>{cards}</Stage>
      </div>

      {supported && !followsPointer && <MaterialFinishesLightHandle onGrab={() => setSweeping(false)} />}

      {showChrome && !compact && <footer className="mf-hud">{actions}</footer>}

      {showChrome && <MaterialFinishesTweaks finish={finish} rig={rig} panel={panel} />}
    </div>
  )
}
