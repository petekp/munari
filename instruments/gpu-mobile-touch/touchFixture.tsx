import { useEffect } from 'react'
import { captureEngine, createManifestDriver, Surface, SurfaceCanvas, unlitSurfaceManifest } from '@petepetrash/munari/gpu'

declare global {
  interface Window {
    touchProbe: {
      original: HTMLInputElement
      firstUsableAt: number | null
      firstSceneAt: number | null
      firstCardSceneAt: number | null
      engine: string | null
      firstInput: { at: number; trusted: boolean; checked: boolean; frame: number | null } | null
      rendererAt: number | null
      fallbackAdapter?: boolean
      scene: Set<number>
      media: Map<number, number>
    }
  }
}

const mediaRows = new Set([0, 1, 3, 6, 9, 13, 16])
const initialMediaRows = new Set([0, 1, 3])
const clip = '/film.mp4'
const unlitOutput = '  return outCol;'
const sceneWitness = unlitSurfaceManifest.wgsl.replace(unlitOutput, `
  if (outCol.r < 0.07 && outCol.g < 0.07 && outCol.b > 0.64 && outCol.b < 0.77 && outCol.a > 0.98) {
    return vec4f(0.03, 0.88, 0.94, 1.0);
  }
${unlitOutput}`)
if (sceneWitness === unlitSurfaceManifest.wgsl) throw new Error('The witness shader could not extend the public unlit output')
const material = createManifestDriver({ ...unlitSurfaceManifest, name: 'mobile-touch-scene-witness', wgsl: sceneWitness }).factory

function Marks({ row, witness = false }: { row: number; witness?: boolean }) {
  return <div className="marks" aria-hidden="true">
    <div className="identity" style={{ background: `rgb(240 ${24 + 10 * row} 240)` }} />
    <div className="phase" />
    {witness && <div className="witness" />}
  </div>
}

export function App({ visibleMedia = false, nativeLazy = false }: { visibleMedia?: boolean; nativeLazy?: boolean }) {
  useEffect(() => {
    if (!visibleMedia) return
    const scroller = document.getElementById('scroller')
    if (!scroller) return
    const waiting = new Map<Element, HTMLVideoElement>()
    for (const video of scroller.querySelectorAll<HTMLVideoElement>('video[data-media-row]:not([src])')) {
      const row = video.closest('.row')
      if (row) waiting.set(row, video)
    }
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue
        const video = waiting.get(entry.target)
        if (video) video.src = clip
        waiting.delete(entry.target)
        observer.unobserve(entry.target)
      }
    }, { root: scroller, rootMargin: '120px 0px' })
    for (const row of waiting.keys()) observer.observe(row)
    return () => observer.disconnect()
  }, [visibleMedia])

  useEffect(() => {
    window.touchProbe.engine = captureEngine().name
    let frame = 0
    let lastBeat = -1
    const tick = (time: number) => {
      const beat = Math.floor(time / 300) % 256
      if (beat !== lastBeat) document.documentElement.style.setProperty('--beat-colour', `rgb(18 ${24 + 14 * (beat % 16)} ${24 + 14 * Math.floor(beat / 16)})`)
      lastBeat = beat
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [])

  return <SurfaceCanvas style={{ paddingTop: 22 }} onReady={renderer => {
    window.touchProbe.rendererAt = performance.now()
    window.touchProbe.fallbackAdapter = renderer.isFallbackAdapter
  }}>
    {Array.from({ length: 18 }, (_, row) => <div className="row" key={row}>
      <Marks row={row} />
      <Surface inScene refresh="live" liveFallback="page" materialFactory={material} onPresentationChange={presentation => {
        const { touchProbe } = window
        if (presentation === 'scene') {
          const presentedAt = performance.now()
          touchProbe.firstSceneAt ??= presentedAt
          if (row === 0) touchProbe.firstCardSceneAt ??= presentedAt
          touchProbe.scene.add(row)
        } else touchProbe.scene.delete(row)
      }}>
        <div className="card">
          <Marks row={row} witness />
          {row === 0 ? <label className="setting"><input id="first-tap" type="checkbox" defaultChecked={false} /><span className="feedback" /><span>Keep this setting</span></label> : <p>Card {row + 1}</p>}
          {mediaRows.has(row) && <video
            src={!visibleMedia || initialMediaRows.has(row) ? clip : undefined}
            width={140} height={88} data-media-row={row} muted autoPlay playsInline loop aria-label={`Card ${row + 1} clip`}
            {...(nativeLazy && !initialMediaRows.has(row) ? { loading: 'lazy' } : undefined)}
          />}
        </div>
      </Surface>
    </div>)}
  </SurfaceCanvas>
}
