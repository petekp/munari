// Presenter log — who painted the card in each page frame of a recording.
//
// A ResizeObserver callback runs after every animation-frame callback of its
// frame, so it sees the clock number and the slot visibility that frame paints,
// whatever order the callbacks ran in.
import type {} from '../screencastCoverage.ts'
import type { Presenter } from './flightHandoffScore.ts'

declare global {
  interface Window {
    __flightPresenters?: {
      first(presenter: Presenter): number | null
      stop(): [number, Presenter][]
    }
  }
}

// Serialized into the page: it must not read module scope.
export function installPresenterLog(slot = '.l14-slot [data-gpu-page-slot]'): void {
  const pageSlot = document.querySelector<HTMLElement>(slot)
  const clock = window.__screencastClock
  if (!pageSlot || !clock) throw new Error('The presenter log needs the page slot and the screencast clock')
  const probe = document.createElement('div')
  probe.style.cssText = 'position:fixed;left:1px;top:0;width:1px;height:1px;pointer-events:none'
  document.body.append(probe)
  const presenters: [number, Presenter][] = []
  let raf = 0
  const observer = new ResizeObserver(() => {
    const frame = clock.current()
    if (frame !== null) presenters.push([frame, pageSlot.style.visibility === 'hidden' ? 'canvas' : 'page'])
  })
  observer.observe(probe)
  const grow = () => {
    probe.style.width = probe.style.width === '1px' ? '2px' : '1px'
    raf = requestAnimationFrame(grow)
  }
  raf = requestAnimationFrame(grow)
  window.__flightPresenters = {
    first: (wanted) => presenters.find(([, presenter]) => presenter === wanted)?.[0] ?? null,
    stop() {
      cancelAnimationFrame(raf)
      observer.disconnect()
      probe.remove()
      return presenters
    },
  }
}
