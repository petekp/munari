// A section reveal — the wrapper owns native visibility and content keys; the existing canvas owns each content's first color draws.
//
// The law: a content's HTML appears on the submission that draws its
// members, and with `keepPrevious` the content it replaces stays on screen
// until that submission, which withholds the replaced content's draws
// (surfaceRevealSection.ts). The root stacks each content in one grid cell,
// in every entry, through inline styles a class cannot override, so the
// replaced and the new content share a box and a change of entry never
// remounts either. So there are two boxes to style: `className` and `style`
// place the root among its siblings, and `contentClassName` and
// `contentStyle` lay out the element that holds the children. On the one
// root box, a caller's `display: flex` was overwritten and a class meant to
// lay out the children styled their wrapper's parent (nightly #178).
//
// decisions.md #108 states the three entries and why each exists.
//
// Ownership: this component owns the DOM, the masks and which content is
// shown; the section owns admission; style.css owns the wait animation,
// which this component pauses while a content replaces one on screen.

import { use, useCallback, useMemo, useRef, useState, type CSSProperties, type HTMLAttributes, type Key, type ReactNode } from 'react'
import { useIsoLayoutEffect } from '../primitives/useIsoLayoutEffect'
import { GpuHostContext, type GpuHost } from './host'
import { SurfaceRevealContext, type RevealScope } from './surfaceRevealContext'
import { createRevealSection, type RevealSectionHandle } from './surfaceRevealSection'

interface SurfaceRevealBaseProps extends Omit<HTMLAttributes<HTMLDivElement>, 'style'> {
  /** Places the root among its siblings. The root is a one-cell grid that stacks the shown and the replaced content, so it takes no `display`. */
  readonly style?: Omit<CSSProperties, 'display'>
  /** Lays out the children: the class of the element that holds them. A replaced content keeps the class it was shown with. */
  readonly contentClassName?: string
  /** Lays out the children: the style of the element that holds them, in the root's one grid cell. */
  readonly contentStyle?: Omit<CSSProperties, 'gridArea'>
  /** Maximum time to wait for the section's Surfaces before showing its available HTML. `0` shows the HTML at once and lets each Surface appear when it can draw. Defaults to 1500 ms. */
  readonly maxWaitMs?: number
}

interface RevealOnce {
  readonly keepPrevious?: false
  /** A new value reveals new content, which mounts as it would under a new `key`. */
  readonly contentKey?: Key
}

interface RevealKeepingPrevious {
  /**
   * Keeps the previous content on screen, inert, until the new content appears.
   * It is not kept when it holds focus, when it appeared with an enclosing
   * `SurfaceReveal`, when `maxWaitMs` is 0, or outside a GPU canvas.
   */
  readonly keepPrevious: true
  readonly contentKey: Key
}

export type SurfaceRevealProps = SurfaceRevealBaseProps & (RevealOnce | RevealKeepingPrevious)

interface Shown {
  readonly key: string
  readonly children: ReactNode
  readonly className: string | undefined
  readonly style: Omit<CSSProperties, 'gridArea'> | undefined
}

interface RevealState {
  readonly key: string
  /** Whether the content joined an enclosing section that was still waiting when it mounted. */
  readonly joined: boolean
  readonly opened: boolean
  readonly previous: Shown | null
}

const contentId = (key: Key | undefined) => (key === undefined ? 'content' : 'key:' + String(key))

interface ContentChange {
  readonly key: string
  readonly joined: boolean
  readonly keep: boolean
  readonly shown: Shown | null
  readonly focusedIn: (key: string) => boolean
}

// The content on screen is the opened one, or the one it is still replacing.
// A content that joined an enclosing reveal has no members of its own to
// withhold, and focus inside a content stays with it, so neither is kept.
// Returning to the kept content discards the waiting one and keeps it shown.
function changeContent(state: RevealState, next: ContentChange): RevealState {
  const current = state.opened && !state.joined && next.shown?.key === state.key ? next.shown : null
  const onScreen = state.opened ? current : state.previous
  if (onScreen?.key === next.key) return { key: next.key, joined: false, opened: true, previous: null }
  const kept = next.keep && onScreen !== null && !next.focusedIn(onScreen.key) ? onScreen : null
  return { key: next.key, joined: next.joined, opened: false, previous: kept }
}

// Every content shares the root's one grid cell, so the replaced and the new content share a box.
// A content that replaces one on screen keeps the wait animation at its hidden start, so its HTML
// appears only with the submission that opens it. Its deadline still releases it (the timer below).
function cellStyle(style: Omit<CSSProperties, 'gridArea'> | undefined, replacing: boolean): CSSProperties {
  return { minWidth: 0, ...style, gridArea: '1 / 1', ...(replacing ? { animationPlayState: 'paused' } : null) }
}

type Contents = Map<string, { readonly section: RevealSectionHandle; readonly el: HTMLDivElement | null }>

export function SurfaceReveal({ maxWaitMs = 1500, keepPrevious = false, contentKey, children, style, contentClassName, contentStyle, ...props }: SurfaceRevealProps) {
  const host = use(GpuHostContext)
  const parent = use(SurfaceRevealContext)
  const key = contentId(contentKey)
  const wait = Number.isFinite(maxWaitMs) ? Math.max(0, maxWaitMs) : 1500
  const [state, setState] = useState<RevealState>(() => ({ key, joined: Boolean(parent?.waiting()), opened: false, previous: null }))
  const shown = useRef<Shown | null>(null)
  const contents = useRef<Contents>(new Map())
  if (state.key !== key) {
    setState(changeContent(state, {
      key,
      joined: Boolean(parent?.waiting()),
      keep: keepPrevious && host !== null && wait > 0,
      shown: shown.current,
      focusedIn: k => Boolean(contents.current.get(k)?.el?.matches(':focus-within')),
    }))
  }
  const currentKey = useRef(key)
  useIsoLayoutEffect(() => {
    shown.current = { key, children, className: contentClassName, style: contentStyle }
    currentKey.current = key
  })
  const previousKey = state.previous?.key ?? null
  const onOpen = useCallback((opened: string) => {
    if (opened !== currentKey.current) return
    if (previousKey !== null) {
      const previous = contents.current.get(previousKey)
      previous?.section.retire()
      if (previous?.el) previous.el.style.visibility = 'hidden'
    }
    setState(s => (s.key === opened ? { ...s, opened: true, previous: null } : s))
  }, [previousKey])
  const rootStyle: CSSProperties & { '--munari-reveal-wait'?: string } = { ...style, display: 'grid', '--munari-reveal-wait': wait + 'ms' }
  return (
    <div {...props} data-munari-reveal-root="" style={rootStyle}>
      {state.previous && (
        <RevealContent key={state.previous.key} id={state.previous.key} contents={contents} host={host} parent={null} waits={false} replaced={null} wait={wait} onOpen={onOpen} inert
          className={state.previous.className} style={state.previous.style}>
          {state.previous.children}
        </RevealContent>
      )}
      <RevealContent key={key} id={key} contents={contents} host={host} parent={state.joined ? parent : null} waits={Boolean(host && !state.joined && !state.opened)} replaced={previousKey} wait={wait} onOpen={onOpen} inert={false}
        className={contentClassName} style={contentStyle}>
        {children}
      </RevealContent>
    </div>
  )
}

interface RevealContentProps {
  readonly id: string
  readonly contents: { readonly current: Contents }
  readonly host: GpuHost | null
  /** The enclosing reveal this content joined, or null when it reveals on its own. */
  readonly parent: RevealScope | null
  readonly waits: boolean
  readonly replaced: string | null
  readonly wait: number
  readonly onOpen: (id: string) => void
  readonly inert: boolean
  readonly className: string | undefined
  readonly style: Omit<CSSProperties, 'gridArea'> | undefined
  readonly children: ReactNode
}

function RevealContent({ id, contents, host, parent, waits, replaced, wait, onOpen, inert, className, style, children }: RevealContentProps) {
  const el = useRef<HTMLDivElement>(null)
  const latest = useRef({ onOpen, replaced })
  useIsoLayoutEffect(() => {
    latest.current = { onOpen, replaced }
  })
  const section = useMemo(() => {
    const replacedSection = () => {
      const replacedId = latest.current.replaced
      return replacedId === null ? null : contents.current.get(replacedId)?.section ?? null
    }
    return createRevealSection(() => {
      el.current?.removeAttribute('data-munari-reveal')
      latest.current.onOpen(id)
    }, host, replacedSection)
  }, [host, id, contents])
  useIsoLayoutEffect(() => {
    const entries = contents.current
    entries.set(id, { section, el: el.current })
    return () => {
      if (entries.get(id)?.section === section) entries.delete(id)
    }
  }, [contents, id, section])
  useIsoLayoutEffect(() => {
    const node = el.current
    if (!waits || !node) return
    const masked = getComputedStyle(node).getPropertyValue('--munari-reveal-pointer').trim() === 'none'
    if (!masked || !wait || node.matches(':focus-within') || !('IntersectionObserver' in globalThis)) {
      section.release()
      return section.cancel
    }
    const endWait = (event: AnimationEvent) => {
      if (event.target === node && event.animationName === 'munari-reveal-wait') section.release()
    }
    const stop = section.observe(node)
    const timer = setTimeout(section.release, wait)
    node.addEventListener('animationend', endWait)
    node.addEventListener('focusin', section.release)
    return () => {
      clearTimeout(timer)
      stop()
      node.removeEventListener('animationend', endWait)
      node.removeEventListener('focusin', section.release)
      section.cancel()
    }
  }, [section, waits, wait])
  const scope = host ? section : null
  return (
    <SurfaceRevealContext value={parent ?? scope}>
      <div ref={el} data-munari-reveal-content="" data-munari-reveal={waits ? '' : undefined} inert={inert || undefined} className={className} style={cellStyle(style, replaced !== null)}>
        {children}
      </div>
    </SurfaceRevealContext>
  )
}
