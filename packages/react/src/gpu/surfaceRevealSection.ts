// A reveal section — one content's members, whose initial color draws the renderer admits together.
//
// The law: with a renderer, a section opens only from a render submission,
// so its HTML and its first color draws appear on one frame. A release (the
// deadline, focus, or no member left to wait for) puts the section on the
// host, which offers it to every submission until one admits it as it
// stands, members or none. Before a release, a submission admits the section
// only when the landing law lands all its members, so an opening member never
// covers the page copy of a Surface outside the section lifting above it
// (decisions.md #111). Without a renderer the canvas draws nothing, and
// a released section opens on the second animation frame. A section that
// admits also withholds the section it replaces from that submission, and a
// retired section withholds its members until they unmount, so the replaced
// content never draws beside the new one.
//
// decisions.md #108 states the three entries and why each exists.
//
// Ownership: SurfaceReveal owns the DOM and the content keys; the renderer
// asks for each section's `admission` and calls `admit` or `withhold`
// (webgpuDraws.ts), and, after submitting, `open` (webgpu.ts).

import { hostInternals, type GpuHost } from './host'
import type { GpuDrawItem } from './gpuDrawTypes'
import type { RevealMember, RevealSection } from './surfaceRevealContext'
import type { FrameDrawItems } from './webgpuDraws'

interface MemberState {
  required: boolean
  visible: boolean | undefined
  card?: GpuDrawItem
  items?: readonly GpuDrawItem[]
  start: number
  end: number
}

export interface RevealSectionHandle {
  member(host: GpuHost): RevealMember | undefined
  waiting(): boolean
  observe(el: HTMLElement): () => void
  /** Opens now, outside a submission: for a section with no canvas to wait for. */
  open(): void
  /** Opens with the next submission, or on the second animation frame when the host has no renderer. */
  release(): void
  /** Takes back a release that has not opened yet: its content unmounted or stopped waiting. */
  cancel(): void
  /** Withholds this section's members from every later submission. */
  retire(): void
  withholdFrom(items: readonly GpuDrawItem[], withheld: Set<GpuDrawItem>): void
}

export function createRevealSection(open: () => void, host: GpuHost | null, replaced: () => RevealSectionHandle | null = () => null): RevealSectionHandle {
  const members = new Set<MemberState>()
  const slots = new Map<Element, MemberState>()
  let boundary: HTMLElement | undefined
  let observer: IntersectionObserver | undefined
  let pending = true
  let released = false
  let retired = false
  let scheduled = false
  let fallback = 0
  const reveals = host ? hostInternals.get(host)?.reveals : undefined

  function waitsFor(member: MemberState) {
    return member.required && member.visible !== false
  }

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
      else handle.release()
    })
  }

  function withholdMembers(items: readonly GpuDrawItem[], withheld: Set<GpuDrawItem>, all: boolean) {
    for (const m of members) {
      if (m.items !== items) continue
      for (let i = m.start; i < m.end; i++) {
        const item = items[i]
        if (item && (all || item.colorWrite || item !== m.card)) withheld.add(item)
      }
    }
  }

  const section: RevealSection = {
    open() {
      if (!pending) return
      pending = false
      handle.cancel()
      observer?.disconnect()
      open()
      host?.invalidate()
    },
    admission(items, prepare) {
      if (retired) return 'retired'
      if (!pending) return null
      if (released || hasExternalSlot()) return 'released'
      const cards = Array.from(members).filter(waitsFor).map(m => (m.items === items ? m.card : undefined))
      return cards.every(card => card?.colorWrite) && cards.every(card => card && prepare(card)) ? 'ready' : 'waiting'
    },
    requires(items, card) {
      return Array.from(members).some(m => waitsFor(m) && m.items === items && m.card === card)
    },
    withhold(items, withheld) {
      withholdMembers(items, withheld, retired)
    },
    admit(items, withheld) {
      replaced()?.withholdFrom(items, withheld)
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
        const preparing = s.waitingFor === 'preparing' || s.waitingFor === 'canvas-missing'
        state.required = s.requestedInScene && s.presentation !== 'scene' && preparing
        wake()
      },
      collect(items: FrameDrawItems, start, card) {
        state.items = items
        state.card = card
        state.start = start
        state.end = items.length
        if (!pending && !retired) return undefined
        items.sections ??= new Set()
        items.sections.add(section)
        return section
      },
      deciding: () => (pending || retired ? section : undefined),
    }
  }

  const handle: RevealSectionHandle = {
    member,
    waiting: () => pending,
    open: section.open,
    release() {
      if (!pending || released) return
      if (!host) {
        section.open()
        return
      }
      released = true
      reveals?.add(section)
      host.invalidate()
      fallback = requestAnimationFrame(() => {
        fallback = requestAnimationFrame(() => {
          if (!host.renderer) section.open()
        })
      })
    },
    cancel() {
      released = false
      reveals?.delete(section)
      cancelAnimationFrame(fallback)
    },
    retire() {
      retired = true
      host?.invalidate()
    },
    withholdFrom(items, withheld) {
      withholdMembers(items, withheld, true)
    },
    observe(el) {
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
      return () => {
        observer?.disconnect()
        observer = undefined
      }
    },
  }
  return handle
}
