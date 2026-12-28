// Handoff fixture — one Surface holding a small form, on either entry, at the
// offsets and sizes the URL sets, so gate:handoff-fidelity can compare each
// handoff's page and scene frames pixel for pixel.
//
// The form holds the content that broke at a handoff before: a field value,
// a placeholder, a button label, a focus ring, and a paragraph that wraps to
// three lines, so a selection can cover part of a line, a whole line, and a
// line break. URL parameters:
//   entry       gpu | root | element   which published entry renders the Surface; element
//                               draws an exclusive /gpu ElementSurface of the form, which
//                               stays on the page and is hidden while the scene draws it
//   engine      snapdom         forces snapDOM capture; omitted: html-in-canvas
//   left        CSS px          the form's horizontal offset past 40 px
//   top         CSS px          the form's vertical offset past 40 px
//   note        CSS length      the note's line height, so the form's height can be fractional
//   noteFill    CSS background  the note's own background; omitted: none
//   canvasTop   CSS px          where the fixed canvas starts
//   canvasHeight CSS px         the canvas's height; omitted: a whole number of px
//   radius      CSS px          the form's corner radius; omitted: square corners
//   border      CSS colour      the form's 1 px border colour; omitted: #d4d4d4
//   fit         1               makes the Surface as wide as the form, so the chrome walk reaches the form's corners
//   backdrop    CSS colour      paints a square box of that colour around the form inside the Surface
//   shadow      1               gives the form a soft drop shadow, padded inside the Surface, whose tail stores alpha 1/255
//   motion      1               adds a bar that slides across the form forever
//   live        1               captures the Surface live (`refresh="live"` on gpu, `live` on root)
//   structure   list | rows     puts the Surface among siblings in place of the form: `list` wraps the second
//                               item of an ordered list, which holds a nested list, whose outside marker and
//                               the numbers after it the page draws; `rows` wraps the second of four rows striped by their position
//   styledById  1               shows a card whose rules name only ids, a control's name and a label's for,
//                               which a copy drops (decisions.md #144)
// `handoffFixture.animate(false)` removes the bar's animation and `animate(true)` restores it, so a
// probe can lift the same content with and without an animation in one page (probe:lift-latency).

import { useEffect, useLayoutEffect, useRef, useState, type FunctionComponent, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { enableSnapdomCapture } from '@petepetrash/munari/snapdom'

type Presentation = 'page' | 'scene' | 'none' | null
interface EntryParts {
  Surface: FunctionComponent<{ canvasId: string; inScene: boolean; live: boolean; onPresentationChange: (presentation: Presentation) => void; children: ReactNode }>
  SurfaceCanvas: FunctionComponent<{ id: string; softwareRendering: 'allow'; frameloop?: 'demand'; pointerMode?: 'surfaces'; style?: object }>
}

const params = new URLSearchParams(location.search)
const entry = params.get('entry') ?? 'gpu'
if (entry !== 'gpu' && entry !== 'root' && entry !== 'element') throw new Error(`Unknown entry ${entry}`)
if (params.get('engine') === 'snapdom') enableSnapdomCapture({ always: true })
const offsetLeft = Number(params.get('left') ?? '0')
const offsetTop = Number(params.get('top') ?? '0')
const noteLineHeight = params.get('note') ?? 'normal'
const noteFill = params.get('noteFill') ?? 'none'
const canvasTop = Number(params.get('canvasTop') ?? '0')
const canvasHeight = Number(params.get('canvasHeight') ?? String(Math.floor(innerHeight - canvasTop - 1)))
const formRadius = Number(params.get('radius') ?? '0')
const formBorder = params.get('border') ?? '#d4d4d4'
const fitsForm = params.get('fit') === '1'
const backdrop = params.get('backdrop')
const shadowed = params.get('shadow') === '1'
const motion = params.get('motion') === '1'
const live = params.get('live') === '1'
const ancestorShift = Number(params.get('shift') ?? '0')
const structure = params.get('structure')
const media = params.get('media')
if (media !== null && media !== 'img' && media !== 'video') throw new Error(`Unknown media ${media}`)
const styledById = params.get('styledById') === '1'
const idCss = !styledById ? '' : `
  #form { width: 340px; box-sizing: border-box; padding: 14px 16px; border: 2px solid #b35900; background: #fff4e0; color: #123; font-family: Georgia, serif; }
  #title { margin: 0 0 8px; font-size: 22px; line-height: 28px; color: #b00020; }
  #form button { display: block; width: 200px; height: 44px; margin: 8px 0; border: 0; font-size: 16px; background: #1d6fe0; color: #fff; }
  label[for="city"] { display: block; margin-bottom: 6px; color: #0a7a35; }
  input[name="city"] { display: block; box-sizing: border-box; width: 240px; height: 36px; border: 3px solid #7a0a6a; font-size: 15px; background: #fdf; color: #307; }
  #note { margin: 8px 0; padding: 6px; background: #dff0ff; }
  #note::before { content: 'Note: '; color: #b00020; }
  #form li:not(#active) { color: #999; }
  .hf-flagged:has(#flag) { background: #cfc; }
`
if (structure !== null && structure !== 'list' && structure !== 'rows') throw new Error(`Unknown structure ${structure}`)
const canvasId = 'handoff-fidelity'

const presentations: Presentation[] = []
const animate = (on: boolean) => document.querySelector<HTMLElement>('#motion span')?.style.setProperty('animation', on ? '' : 'none')
const fixture = { presentations, request(_inScene: boolean) {}, animate }
Object.assign(window, { handoffFixture: fixture })

const css = `
  body { margin: 0; background: #fff; }
  .hf-form { width: 340px; padding: 14px 16px; box-sizing: border-box; background: #fff; color: #111; border: 1px solid ${formBorder}; border-radius: ${formRadius}px; font: 15px sans-serif; }
  .hf-form label { display: block; margin-bottom: 6px; }
  .hf-form input { display: block; width: 100%; box-sizing: border-box; height: 32px; margin-bottom: 8px; padding: 0 8px; border: 1px solid #8a8a8a; border-radius: 0; font: inherit; background: #fff; color: #111; caret-color: transparent; outline: none; }
  .hf-form input::placeholder { color: #767676; }
  .hf-form input:is(:focus-visible, [data-focus-visible]) { outline: 2px solid #000; outline-offset: 1px; }
  .hf-form button { font: inherit; padding: 4px 12px; border: 1px solid #8a8a8a; background: #f2f2f2; color: #111; border-radius: 4px; }
  .hf-form p { margin: 8px 0 0; font-size: 13px; line-height: ${noteLineHeight}; background: ${noteFill}; color: #444; }
  .hf-track { position: relative; height: 24px; margin-top: 8px; overflow: hidden; background: #eee; }
  .hf-track span { position: absolute; left: 0; top: 0; width: 60px; height: 24px; background: #111; animation: hf-slide 1.2s linear infinite; }
  @keyframes hf-slide { from { transform: translateX(0); } to { transform: translateX(246px); } }
  .hf-shadow { padding: 24px 32px 48px; }
  .hf-shadow .hf-form { box-shadow: 0 12px 28px rgba(15, 23, 42, 0.12); }
  .hf-below { width: 340px; margin: 8px 0 0; font: 13px sans-serif; color: #444; }
  ${entry === 'element' ? '#form { will-change: transform; }' : ''}
  .hf-list { width: 300px; margin: 0; padding: 0 0 0 40px; font: 15px/1.4 sans-serif; color: #111; }
  .hf-list li { padding: 4px 0; }
  .hf-rows { width: 340px; font: 15px/1.4 sans-serif; color: #111; }
  .hf-row { padding: 6px 10px; }
  ${idCss}
  .hf-rows > :nth-child(even) .hf-row, .hf-rows > .hf-row:nth-child(even) { background: #dfe8f7; }
`

const form = styledById ? (
  <div id="form">
    <h3 id="title">City card</h3>
    <label htmlFor="city">City</label>
    <input name="city" id="city" defaultValue="Lisbon" autoComplete="off" />
    <button type="button">Save</button>
    <p id="note">Styled by the page.</p>
    <ul><li id="active">Active</li><li>Other</li></ul>
    <div className="hf-flagged"><i id="flag">Flagged</i></div>
  </div>
) : (
  <div className="hf-form" id="form">
    <label htmlFor="email">Email address</label>
    <input id="email" type="email" autoComplete="off" defaultValue="ada@example.com" />
    <input id="name" type="text" autoComplete="off" placeholder="Your name" />
    <button type="button" id="save">Save changes</button>
    <p id="note">We send one letter a month, and nothing else. Every letter ends with a link that takes your address off the list at once.</p>
    {motion && <div className="hf-track" id="motion"><span /></div>}
  </div>
)

const content = shadowed ? <div className="hf-shadow">{form}</div> : form

function makeDirectImgUrl(): string {
  // Draw at 2x (480x240 for a 240x120 CSS px box) so DPR 2 renders 1:1 without
  // Chrome's page compositor upscaling the right edge, and DPR 1 averages 2x2 identical pixels.
  const c = document.createElement('canvas')
  c.width = 480
  c.height = 240
  const ctx = c.getContext('2d')
  if (!ctx) throw new Error('2d context unavailable')
  ctx.fillStyle = '#e03131'
  ctx.fillRect(0, 0, 240, 120)
  ctx.fillStyle = '#2f9e44'
  ctx.fillRect(240, 0, 240, 120)
  ctx.fillStyle = '#1971c2'
  ctx.fillRect(0, 120, 240, 120)
  ctx.fillStyle = '#f59f00'
  ctx.fillRect(240, 120, 240, 120)
  return c.toDataURL('image/png')
}

const DIRECT_IMG_URL = media === 'img' ? makeDirectImgUrl() : ''

function DirectVideo() {
  const ref = useRef<HTMLVideoElement | null>(null)
  useEffect(() => {
    const vid = ref.current
    if (!vid) return
    const src = document.createElement('canvas')
    src.width = 120
    src.height = 80
    const ctx = src.getContext('2d')
    if (!ctx) return
    ctx.fillStyle = '#e03131'
    ctx.fillRect(0, 0, 120, 80)
    const stream = src.captureStream(30)
    vid.srcObject = stream
    void vid.play().catch(() => {})
    return () => { for (const track of stream.getTracks()) track.stop() }
  }, [])
  return <video ref={ref} muted playsInline autoPlay style={{ width: 120, height: 80, display: 'block' }} />
}

function Fixture({ parts }: { parts: EntryParts }) {
  const [inScene, request] = useState(false)
  fixture.request = request
  const { Surface, SurfaceCanvas } = parts
  const surface = (children: ReactNode) => (
    <Surface canvasId={canvasId} inScene={inScene} live={live} onPresentationChange={presentation => presentations.push(presentation)}>
      {children}
    </Surface>
  )
  const held = backdrop === null ? content : <div style={{ background: backdrop }}>{content}</div>
  const body = media === 'img' ? (
    surface(<img id="form" src={DIRECT_IMG_URL} alt="direct" style={{ width: 240, height: 120, display: 'block' }} />)
  ) : media === 'video' ? (
    surface(<DirectVideo />)
  ) : structure === 'list' ? (
    <ol className="hf-list" id="list">
      <li>Alpha, the first item</li>
      {surface(<li id="form">Beta, the item the scene takes<ul><li>its first point</li><li>its second point</li></ul></li>)}
      <li>Gamma, the third item</li>
      <li>Delta, the fourth item</li>
    </ol>
  ) : structure === 'rows' ? (
    <div className="hf-rows" id="list">
      <div className="hf-row">Row one</div>
      {surface(<div className="hf-row" id="form">Row two, the row the scene takes</div>)}
      <div className="hf-row">Row three</div>
      <div className="hf-row">Row four</div>
    </div>
  ) : surface(held)
  return (
    <>
      <style>{css}</style>
      <div style={{ paddingTop: 40 + offsetTop, paddingLeft: 40 + offsetLeft, width: fitsForm ? 340 : undefined, transform: ancestorShift ? `translate(${ancestorShift}px, ${ancestorShift}px)` : undefined }}>
        {body}
        <p className="hf-below" id="below">This line sits below the Surface, so a page slot of the wrong height moves it.</p>
      </div>
      {/* An ElementSurface refuses a canvas that scrolls apart from its element (elementPlacement.ts), and a fixed canvas does. */}
      <div style={{ position: entry === 'element' ? 'absolute' : 'fixed', left: 0, top: canvasTop, width: '100vw', height: canvasHeight, pointerEvents: 'none' }}>
        <SurfaceCanvas id={canvasId} softwareRendering="allow" style={{ position: 'absolute', inset: 0 }} />
      </div>
    </>
  )
}

type SurfaceProps = Parameters<EntryParts['Surface']>[0]
type SurfaceCanvasProps = Parameters<EntryParts['SurfaceCanvas']>[0]

async function load(): Promise<EntryParts> {
  if (entry === 'element') {
    const gpu = await import('@petepetrash/munari/gpu')
    // The form stays on the page, where the ElementSurface copies it from.
    const ElementEntry = ({ live: isLive, children, ...props }: SurfaceProps) => {
      const [form, setForm] = useState<HTMLElement | null>(null)
      useLayoutEffect(() => { setForm(document.getElementById('form')) }, [])
      return <>{children}<gpu.ElementSurface {...props} element={form} refresh={isLive ? 'live' : 'auto'} /></>
    }
    return { Surface: ElementEntry, SurfaceCanvas: (props: SurfaceCanvasProps) => <gpu.SurfaceCanvas {...props} /> }
  }
  if (entry === 'gpu') {
    const gpu = await import('@petepetrash/munari/gpu')
    return { Surface: ({ live: isLive, ...props }: SurfaceProps) => <gpu.Surface {...props} refresh={isLive ? 'live' : 'auto'} />, SurfaceCanvas: (props: SurfaceCanvasProps) => <gpu.SurfaceCanvas {...props} /> }
  }
  const root = await import('@petepetrash/munari')
  return { Surface: (props: SurfaceProps) => <root.Surface {...props} />, SurfaceCanvas: (props: SurfaceCanvasProps) => <root.SurfaceCanvas {...props} camera={{ fov: 75 }} /> }
}

const container = document.getElementById('root')
if (!container) throw new Error('The handoff fixture needs a #root element')
createRoot(container).render(<Fixture parts={await load()} />)
