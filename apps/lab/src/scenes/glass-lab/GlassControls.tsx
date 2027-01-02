// Control study — keep the live interaction independent of the recorded comparisons.
import { useState } from 'react'
import { useReadyAfterFonts } from '../../components/siteOpening'
import { GlassControl } from './GlassControl'
import type { Kind } from './glassControlMotion'
import './glassControls.css'

const controls = { switch: 'Switch', slider: 'Slider', segments: 'Segments' }
const kinds: Kind[] = ['switch', 'slider', 'segments']

export function GlassControls({ onReady }: { readonly onReady?: () => void } = {}) {
  useReadyAfterFonts(onReady)
  const [kind, show] = useState<Kind>('segments')
  return (
    <main className="gl-controls">
      <header>
        <a href="?scene=glass-lab">Glass lab</a>
        <nav aria-label="Control">
          {kinds.map((k) => (
            <button key={k} type="button" aria-pressed={kind === k} onClick={() => show(k)}>
              {controls[k]}
            </button>
          ))}
        </nav>
      </header>
      <section aria-label={controls[kind]}>
        <GlassControl key={kind} kind={kind} canvasId="glass-control" />
      </section>
    </main>
  )
}
