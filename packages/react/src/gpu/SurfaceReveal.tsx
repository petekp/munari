// A one-shot section reveal — the wrapper owns native visibility and the existing canvas owns its first color draws.
import { use, useMemo, useRef, useState, type CSSProperties, type HTMLAttributes } from 'react'
import { useIsoLayoutEffect } from '../primitives/useIsoLayoutEffect'
import { GpuHostContext, type GpuHost } from './host'
import type { GpuDrawItem } from './gpuGeometry'
import { SurfaceRevealContext, type RevealMember, type RevealSection } from './surfaceRevealContext'

export interface SurfaceRevealProps extends HTMLAttributes<HTMLDivElement> {
  /** Maximum time to reserve the section's space before showing its available HTML. Defaults to 1500 ms. */
  readonly maxWaitMs?: number
}

interface MemberState {
  required: boolean
  visible: boolean | undefined
  card?: GpuDrawItem
  items?: readonly GpuDrawItem[]
  start: number
  end: number
}

function createSection(open: () => void, host: GpuHost | null) {
  const members = new Set<MemberState>()
  const slots = new Map<Element, MemberState>()
  let boundary: HTMLElement | undefined
  let observer: IntersectionObserver | undefined
  let pending = true
  let scheduled = false

  function hasExternalSlot() {
    for (const slot of slots.keys()) if (boundary && !boundary.contains(slot)) return true
    return false
  }

  function wake() {
    if (!pending || scheduled) return
    scheduled = true
    queueMicrotask(() => {
      scheduled = false
      if (!pending || !observer) return
      if (!hasExternalSlot() && Array.from(members).some(m => m.required && m.visible !== false)) host?.invalidate()
      else section.open()
    })
  }

  const section: RevealSection = {
    open() {
      if (!pending) return
      pending = false
      observer?.disconnect()
      open()
      host?.invalidate()
    },
    admit(items, prepare, withheld) {
      if (!pending) return false
      if (hasExternalSlot()) return true
      const required = Array.from(members).filter(m => m.required && m.visible !== false)
      const cards = required.map(m => m.items === items ? m.card : undefined)
      const drawable = cards.every(card => card?.colorWrite)
      if (drawable && cards.every(card => card && prepare(card))) return true
      for (const m of members) {
        if (m.items !== items) continue
        for (let i = m.start; i < m.end; i++) {
          const item = items[i]
          if (item && (item.colorWrite || item !== m.card)) withheld.add(item)
        }
      }
      return false
    },
  }

  function member(memberHost: GpuHost): RevealMember | undefined {
    if (memberHost !== host) return
    const state: MemberState = { required: true, visible: undefined, start: 0, end: 0 }
    return {
      attach(slot) {
        members.add(state)
        state.visible = undefined
        if (slot) {
          slots.set(slot, state)
          observer?.observe(slot)
        }
        wake()
        return () => {
          members.delete(state)
          if (slot) {
            observer?.unobserve(slot)
            slots.delete(slot)
          }
          wake()
        }
      },
      status(s) {
        const preparing = s.reason?.code === 'preparing' || s.reason?.code === 'canvas-missing'
        state.required = s.requestedInScene && s.presentation !== 'scene' && preparing
        wake()
      },
      collect(items, start, card) {
        if (!pending) return
        state.items = items
        state.card = card
        state.start = start
        state.end = items.length
        items.sections ??= new Set()
        items.sections.add(section)
      },
    }
  }

  return {
    member, open: section.open,
    observe(el: HTMLElement) {
      boundary = el
      observer = new IntersectionObserver(entries => {
        for (const entry of entries) {
          const state = slots.get(entry.target)
          if (state) state.visible = entry.isIntersecting && entry.intersectionRect.width > 0 && entry.intersectionRect.height > 0
        }
        wake()
      })
      for (const slot of slots.keys()) observer.observe(slot)
      wake()
      return () => { observer?.disconnect(); observer = undefined }
    },
  }
}

export function SurfaceReveal({ maxWaitMs = 1500, children, style, ...props }: SurfaceRevealProps) {
  const host = use(GpuHostContext)
  const parent = use(SurfaceRevealContext)
  const [nested] = useState(Boolean(parent))
  const root = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  const section = useMemo(() => createSection(() => {
    root.current?.removeAttribute('data-munari-reveal')
    setOpen(true)
  }, host), [host])
  const waiting = Boolean(host && !nested && !open)
  const wait = Number.isFinite(maxWaitMs) ? Math.max(0, maxWaitMs) : 1500
  useIsoLayoutEffect(() => {
    const el = root.current
    if (!waiting || !el) return
    const masked = getComputedStyle(el).getPropertyValue('--munari-reveal-pointer').trim() === 'none'
    if (!masked || !wait || el.matches(':focus-within') || !('IntersectionObserver' in globalThis)) {
      section.open()
      return
    }
    const endWait = (event: AnimationEvent) => {
      if (event.target === el && event.animationName === 'munari-reveal-wait') section.open()
    }
    const stop = section.observe(el)
    const timer = setTimeout(section.open, wait)
    el.addEventListener('animationend', endWait)
    el.addEventListener('focusin', section.open)
    return () => {
      clearTimeout(timer)
      stop()
      el.removeEventListener('animationend', endWait)
      el.removeEventListener('focusin', section.open)
    }
  }, [section, waiting, wait])
  const wrapperStyle: CSSProperties & { '--munari-reveal-wait'?: string } = { ...style, '--munari-reveal-wait': wait + 'ms' }
  return (
    <SurfaceRevealContext value={parent ?? (waiting ? section.member : null)}>
      <div {...props} ref={root} data-munari-reveal={waiting ? '' : undefined} style={wrapperStyle}>{children}</div>
    </SurfaceRevealContext>
  )
}
