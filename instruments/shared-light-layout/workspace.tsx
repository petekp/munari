import { useState, type CSSProperties, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import {
  Surface,
  SurfaceCanvas,
  SurfaceReveal,
  createSurfaceLight,
  type GpuRenderer,
  type SurfaceFinish,
  type SurfaceLight,
  type SurfaceFrameContext,
} from '@petepetrash/munari/gpu'
import { finishes, type FinishPreset } from '../../registry/finishes/finishes'
import { inks } from '../../registry/finishes/inks'

export type Mode = 'native' | 'unlit' | 'opaque' | 'glass' | 'fault'
export interface Session {
  id: string
  mode: Mode
  key: SurfaceLight
  accepted: Set<string>
  firstSceneAt: number | null
  renderer: GpuRenderer | null
  lost: string[]
  marks: number
  previews: number
  revealSections: boolean
  checkOverlap: boolean
  registerGlassFirst: boolean
  raisedAction: boolean
  live: Map<string, HTMLDivElement>
  inspector: { settings: ReactNode; recorder: ReactNode }
}

function raiseAction(frame: SurfaceFrameContext) {
  frame.setPose({ ...frame.basePose, z: frame.basePose.z + 2 })
  return false
}
type PartProps = { session: Session; name: string; preset: FinishPreset; kind: string; children: ReactNode }
type BodyStyle = CSSProperties & { '--base': string; '--ink': string }

function Part({ session, name, preset, kind, children }: PartProps) {
  const base = finishes[preset]
  const style: BodyStyle = { '--base': base.color ?? '#444', '--ink': inks[preset].ink }
  const getsFinish = session.mode !== 'unlit' && !(session.mode === 'fault' && name === 'take-2')
  const finish: SurfaceFinish | undefined = getsFinish ? { ...base, text: 'unlit' } : undefined
  const face = (
    <div
      className={'mc-skin mc-' + kind + (preset === 'glass-frosted' ? ' glass' : '')}
      style={style}
      data-content={name}
      ref={(element) => {
        if (element) session.live.set(name, element)
        else session.live.delete(name)
      }}
    >
      {children}
    </div>
  )
  return (
    <div className="mc-slot" data-part={name} data-preset={preset}>
      {session.mode === 'native' ? (
        face
      ) : (
        <Surface
          canvasId={session.id}
          inScene
          finish={finish}
          onFrame={name === 'mark' && session.raisedAction ? raiseAction : undefined}
          onPresentationChange={(presentation) => {
            if (presentation === 'scene') {
              session.accepted.add(name)
              session.firstSceneAt ??= performance.now()
            } else session.accepted.delete(name)
          }}
        >
          {face}
        </Surface>
      )}
    </div>
  )
}

const takes = ['Morning room', 'Street tone', 'North platform', 'Courtyard', 'Footbridge', 'Night train']
const clipDuration = ['02:18', '00:46', '01:21', '03:07', '00:58', '01:44']
const listFinishes: FinishPreset[] = [
  'paper-office',
  'polymer-charcoal',
  'paper-kraft',
  'aluminum-blue',
  'rubber-grip',
  'ceramic-celadon',
]
const readouts = [
  ['duration', 'Length', '02:18', 'paper-office'],
  ['format', 'Format', '48 kHz', 'ceramic-celadon'],
  ['peak', 'Peak', '−6 dB', 'rubber-black'],
] as const

function Workspace({ session }: { session: Session }) {
  const Group = session.revealSections ? SurfaceReveal : 'div'
  const [take, setTake] = useState(0)
  const [view, setView] = useState('Edit')
  const [marked, setMarked] = useState(false)
  const part = (name: string, preset: FinishPreset, kind: string, children: ReactNode) => (
    <Part key={name} session={session} name={name} preset={preset} kind={kind}>
      {children}
    </Part>
  )
  const mark = () => {
    session.marks++
    setMarked((value) => !value)
  }
  const markAction = (
    <div className="mc-float">
      {part(
        'mark',
        session.mode === 'glass' ? 'glass-frosted' : 'ceramic-celadon',
        'mark',
        <button type="button" className="mc-button" aria-pressed={marked} onClick={mark}>
          <span className={'mc-dot' + (marked ? ' on' : '')} aria-hidden="true" />
          {marked ? 'Marked' : 'Mark take'}
        </button>,
      )}
    </div>
  )
  return (
    <div className="studio">
      <header className="studio-header">
        {part(
          'title',
          'aluminum-blue',
          'title',
          <>
            <small>SESSION 04</small>
            <h1>Field recordings</h1>
          </>,
        )}
        {(['Edit', 'Review'] as const).map((label) =>
          part(
            label.toLowerCase(),
            label === 'Edit' ? 'lacquer-crimson' : 'ceramic-celadon',
            'tool',
            <button
              type="button"
              className="mc-button"
              aria-pressed={view === label}
              onClick={() => setView(label)}
            >
              {label}
            </button>,
          ),
        )}
      </header>
      <div className="studio-body">
        <section className="column">
          <h2>Takes</h2>
          <Group>
            <div className="clips">
              {takes.map((label, i) =>
                part(
                  'take-' + (i + 1),
                  listFinishes[i] ?? 'paper-office',
                  'row',
                  <button type="button" className="mc-button" aria-pressed={take === i} onClick={() => setTake(i)}>
                    <span>{label}</span>
                    <small>{clipDuration[i]}</small>
                  </button>,
                ),
              )}
            </div>
          </Group>
        </section>
        <section className="column">
          <h2>{view === 'Edit' ? 'Take editor' : 'Take review'}</h2>
          <Group>
            <div className="mc-wave-box" data-check-overlap={session.checkOverlap || undefined}>
              {session.registerGlassFirst && markAction}
              {part(
                'waveform',
                'polymer-charcoal',
                'wave',
                <>
                  <small>TAKE {String(take + 1).padStart(2, '0')}</small>
                  <h3>{takes[take]}</h3>
                  <div className="mc-bars" aria-hidden="true">
                    {Array.from({ length: 74 }, (_, i) => (
                      <i
                        key={i}
                        style={{
                          height: 10 + Math.abs(Math.sin((i + take) * 0.37) * Math.cos(i * 0.14)) * 66 + 'px',
                        }}
                      />
                    ))}
                  </div>
                  {session.checkOverlap && (
                    <button
                      type="button"
                      className="mc-preview"
                      aria-label="Preview waveform"
                      onClick={() => { session.previews++ }}
                    />
                  )}
                </>,
              )}
              {!session.registerGlassFirst && markAction}
            </div>
          </Group>
          <div className="metrics">
            {readouts.map(([name, label, value, preset]) =>
              part(
                name,
                preset,
                'metric',
                <>
                  <small>{label}</small>
                  <strong>{name === 'duration' ? clipDuration[take] : value}</strong>
                </>,
              ),
            )}
          </div>
          {part(
            'notes',
            'paper-kraft',
            'note',
            <>
              <strong>Session notes</strong>
              <span>Room tone before the first train.</span>
            </>,
          )}
        </section>
        <section className="column inspector">
          <h2>Inspector</h2>
          {part('settings', 'paper-office', 'form', session.inspector.settings)}
          {part('recorder', 'velvet-midnight', 'product', session.inspector.recorder)}
        </section>
      </div>
    </div>
  )
}

export function Studio({ session }: { session: Session }) {
  const contents = <Workspace session={session} />
  if (session.mode === 'native') return <main id="studio-scroll">{contents}</main>
  const stationary = new URLSearchParams(location.search).get('canvas') === 'stationary'
  const canvas = (
    <SurfaceCanvas
      id={session.id}
      frameloop="demand"
      lighting={{ key: session.key, rim: false, environmentIntensity: 0.6 }}
      style={stationary ? { height: '100%' } : { minHeight: '100%' }}
      onReady={(renderer) => {
        session.renderer = renderer
      }}
      onRendererLost={(reason) => session.lost.push(reason)}
    >
      {stationary ? <main id="studio-scroll">{contents}</main> : contents}
    </SurfaceCanvas>
  )
  return stationary ? canvas : <main id="studio-scroll">{canvas}</main>
}

export function createWorkspace(container: HTMLElement, inspector: Session['inspector']) {
  const root = createRoot(container)
  const key = createSurfaceLight({
    x: innerWidth * 0.22,
    y: innerHeight * 0.26,
    z: 400,
    brightness: 1,
    size: [290, 80],
  })
  let mount = 0
  function show(mode: Mode) {
    const params = new URLSearchParams(location.search)
    const session: Session = {
      id: 'field-studio-' + ++mount,
      mode,
      key,
      accepted: new Set(),
      firstSceneAt: null,
      renderer: null,
      lost: [],
      marks: 0,
      previews: 0,
      revealSections: params.get('reveal') === 'sections',
      checkOverlap: params.get('check') === 'overlap',
      registerGlassFirst: params.get('check') === 'overlap' && params.get('register') === 'glass-first',
      raisedAction: params.get('overlap') === 'raised',
      live: new Map(),
      inspector,
    }
    root.render(<Studio key={session.id} session={session} />)
    return session
  }
  return { key, show }
}
