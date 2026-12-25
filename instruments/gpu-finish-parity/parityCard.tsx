// Parity card — the card DOM, finish and measured boxes that the Three.js and
// WebGPU harnesses share, so that only their renderers differ.

import type { SurfaceFinish } from '@petepetrash/munari'
import type { FinishPreset } from '../../registry/finishes/finishes'
import { PARITY_FINISHES, PARITY_INKS, PARITY_PRESETS, type ParityRigKind, cardMarkupCopy } from './parityData'

declare global {
  interface Window {
    __parityReady?: boolean
    __parityBoxes?: () => readonly { readonly id: string; readonly left: number; readonly top: number; readonly width: number; readonly height: number }[]
  }
}

export function readRig(): ParityRigKind {
  const q = new URLSearchParams(window.location.search).get('rig')
  return q === 'point' ? 'point' : 'softbox'
}

export const TOTAL_SURFACES = PARITY_PRESETS.length + 1

export function ParityCardDom({ preset }: { readonly preset: FinishPreset }) {
  const copy = cardMarkupCopy(preset)
  const ink = PARITY_INKS[preset]
  return (
    <div className="parity-card" style={{ color: ink.ink }}>
      <div>
        <div className="parity-title">{copy.title}</div>
        <div className="parity-sub" style={{ color: ink.quietInk }}>{copy.detail}</div>
      </div>
      <div className="parity-footer" style={{ color: ink.quietInk }}>
        <span>THREE</span>
        <span>PARITY</span>
      </div>
    </div>
  )
}

export function ParityBackdropDom() {
  return (
    <div className="parity-backdrop">
      <div className="parity-stripe" style={{ background: '#e85d04' }}>EMBER #E85D04</div>
      <div className="parity-stripe" style={{ background: '#00b4d8' }}>CYAN #00B4D8</div>
      <div className="parity-stripe" style={{ background: '#1e293b' }}>SLATE #1E293B</div>
    </div>
  )
}

export function cardFinish(preset: FinishPreset): SurfaceFinish {
  return { ...PARITY_FINISHES[preset], text: 'lit' }
}

export function readParityBoxes() {
  return [...document.querySelectorAll('[data-parity-card]')].map((el) => {
    const r = el.getBoundingClientRect()
    return {
      id: el.getAttribute('data-parity-card') ?? '',
      left: r.left,
      top: r.top,
      width: r.width,
      height: r.height,
    }
  })
}
