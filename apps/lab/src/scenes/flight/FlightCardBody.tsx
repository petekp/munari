// Flight board card data, accessible Move disclosure menu, and shared CardBody —
// rendered identically on the page slot and inside the offscreen WebGPU capture.

import { useEffect, useRef, useState } from 'react'

export interface Card {
  id: string
  code: string
  tag: string
  title: string
  body: string
  note: string
  done: boolean
}

export type ColId = 'queue' | 'today'

// A release that brings no click, such as the end of a touch drag or a long
// press, closes the panel after this wait. A browser holds a tap's click up to
// 300 ms only on a page that can zoom by double tap; this page's device-width
// viewport cannot, so a tap's click arrives well inside it.
const TAP_CLICK_WAIT_MS = 300

export const COLS: { id: ColId; name: string }[] = [
  { id: 'queue', name: 'Queue' },
  { id: 'today', name: 'Today' },
]

export const SEED: Card[] = [
  {
    id: 'c1',
    code: '01',
    tag: 'shader',
    title: 'Scissor each glass pass',
    body: 'Every SDF pass is full-screen. Clip it to the panel’s screen AABB.',
    note: '',
    done: false,
  },
  {
    id: 'c2',
    code: '02',
    tag: 'a11y',
    title: 'Announcer kit',
    body: 'Live-region plumbing for scene-level focus moves.',
    note: 'after the demo',
    done: false,
  },
  {
    id: 'c3',
    code: '03',
    tag: 'perf',
    title: 'Measure the upload ceiling',
    body: '64–96 concurrent painting sources at 120 Hz — is that still true?',
    note: '',
    done: true,
  },
  {
    id: 'c4',
    code: '04',
    tag: 'docs',
    title: 'Write down the depth-order bug',
    body: 'Distance to the eye is not depth. Any centred scene hides it.',
    note: 'blocked on repro',
    done: false,
  },
  {
    id: 'c5',
    code: '05',
    tag: 'spike',
    title: 'Pick this card up',
    body: 'It is still a DOM element. Type in the field while it is in the air.',
    note: '',
    done: false,
  },
  {
    id: 'c6',
    code: '06',
    tag: 'chrome',
    title: 'Shadow swap at touchdown',
    body: 'Grab and land trade shadow layers. Identity at h=0 or it pops.',
    note: '',
    done: false,
  },
  {
    id: 'c7',
    code: '07',
    tag: 'transfer',
    title: 'Pin density to the plate, not the frame',
    body: 'Sharpness is supply × phase × transfer — three budgets, three bugs.',
    note: '',
    done: true,
  },
  {
    id: 'c8',
    code: '08',
    tag: 'pointer',
    title: 'Foreign captures stay silent',
    body: 'A held-button move that began off-surface is not ours to retell.',
    note: '',
    done: false,
  },
  {
    id: 'c9',
    code: '09',
    tag: 'physics',
    title: 'Throw one of these',
    body: 'It lands where you let go. Fling it across, or hold ✕ and toss the wad away.',
    note: '',
    done: false,
  },
]

export const START = {
  queue: ['c1', 'c2', 'c4', 'c8', 'c9'],
  today: ['c3', 'c5', 'c6', 'c7'],
} satisfies Record<ColId, string[]>

export interface CardBodyProps {
  card: Card
  dragging?: boolean
  onChange: (patch: Partial<Card>) => void
  onGrab?: (e: React.PointerEvent<HTMLDivElement>) => void
  onDelete?: (e?: React.PointerEvent<HTMLButtonElement>) => void
  column: ColId
  position: number
  counts: Record<ColId, number>
  onMove: (column: ColId, position: number) => void
  onOpenMove: (request: { open: () => void; cancel: () => void }) => 'open' | 'deferred' | 'blocked'
}

function CardMove({
  card,
  column,
  position,
  counts,
  onMove,
  onOpenMove,
}: Pick<CardBodyProps, 'card' | 'column' | 'position' | 'counts' | 'onMove' | 'onOpenMove'>) {
  const disclosure = useRef<HTMLDetailsElement>(null)
  const summary = useRef<HTMLElement>(null)
  const pendingOpen = useRef<(() => void) | null>(null)
  const [destination, setDestination] = useState({ column, position })
  const columnId = `flight-column-${card.id}`
  const positionId = `flight-position-${card.id}`

  const close = () => {
    pendingOpen.current = null
    if (disclosure.current) disclosure.current.open = false
    summary.current?.focus({ preventScroll: true })
  }

  useEffect(() => {
    const details = disclosure.current
    if (!details) return
    let release: ((event: PointerEvent) => void) | null = null
    let clicked: (() => void) | null = null
    let closing = 0
    const stopWaiting = () => {
      window.clearTimeout(closing)
      closing = 0
      if (clicked) window.removeEventListener('click', clicked, true)
      clicked = null
      if (!release) return
      window.removeEventListener('pointerup', release, true)
      window.removeEventListener('pointercancel', release, true)
      release = null
    }
    const collapse = () => {
      stopWaiting()
      details.open = false
    }
    // Capture, so the panel has closed before a press on this card's title
    // measures the card for its flight; React's handler would measure the
    // open card. Any other press closes the panel once its release has been
    // handled: closing moves the cards below this one up by the panel's
    // height, out from under a hand that holds one of them, a control it
    // pressed, or the slot a carry drops into. The first press to find the
    // panel open owns that close; a second finger's release does not. A new
    // primary press means the owner's release was lost, such as outside the
    // window or under a context menu, so it takes the close over, and a press
    // inside the panel drops it.
    const outside = (event: PointerEvent) => {
      const target = event.target
      if (!(target instanceof Node) || event.button !== 0) return
      if (details.contains(target)) {
        stopWaiting()
        return
      }
      pendingOpen.current = null
      if (!details.open) return
      if (details.closest('.l14-card')?.contains(target)) {
        collapse()
        return
      }
      if ((release || closing) && !event.isPrimary) return
      stopWaiting()
      const { pointerId } = event
      const closeSoon = () => {
        stopWaiting()
        closing = window.setTimeout(collapse)
      }
      // A mouse release brings its click in the same task. A touch or pen
      // tap's click comes later as its own input event, hit-tested where the
      // cards are when it arrives, so the close waits for it. Closing a task
      // after the release made a tap on Done below an open Move miss in one
      // of three gate:lab-interactions runs (2026-12-15).
      release = (up: PointerEvent) => {
        if (up.pointerId !== pointerId) return
        if (up.type !== 'pointerup' || up.pointerType === 'mouse') {
          closeSoon()
          return
        }
        stopWaiting()
        clicked = closeSoon
        window.addEventListener('click', clicked, true)
        closing = window.setTimeout(collapse, TAP_CLICK_WAIT_MS)
      }
      window.addEventListener('pointerup', release, true)
      window.addEventListener('pointercancel', release, true)
    }
    // A panel that closes some other way, such as Escape, drops its pending
    // close, so a release cannot close it once it opens again. The toggle
    // event arrives a task after the change, so an open panel's would cancel
    // the close a press made meanwhile.
    const onToggle = () => {
      if (!details.open) stopWaiting()
    }
    document.addEventListener('pointerdown', outside, true)
    details.addEventListener('toggle', onToggle)
    window.addEventListener('blur', stopWaiting)
    return () => {
      pendingOpen.current = null
      stopWaiting()
      document.removeEventListener('pointerdown', outside, true)
      details.removeEventListener('toggle', onToggle)
      window.removeEventListener('blur', stopWaiting)
    }
  }, [])

  const positions = counts[destination.column] + (destination.column === column ? 0 : 1)
  return (
    <details
      ref={disclosure}
      className="l14-move"
      data-nodrag
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || (!disclosure.current?.open && !pendingOpen.current)) return
        event.stopPropagation()
        close()
      }}
    >
      <summary
        ref={summary}
        aria-label={`Move ${card.title}`}
        onClick={(event) => {
          if (pendingOpen.current) {
            event.preventDefault()
            close()
            return
          }
          if (disclosure.current?.open) return
          setDestination({ column, position })
          const open = () => {
            if (pendingOpen.current !== open || !disclosure.current) return
            pendingOpen.current = null
            disclosure.current.open = true
            summary.current?.focus({ preventScroll: true })
            disclosure.current.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' })
          }
          pendingOpen.current = open
          const opening = onOpenMove({
            open,
            cancel: () => {
              if (pendingOpen.current === open) pendingOpen.current = null
            },
          })
          if (opening !== 'deferred') pendingOpen.current = null
          if (opening !== 'open') event.preventDefault()
        }}
      >
        Move
      </summary>
      <form aria-label={`Move ${card.title}`}
        onSubmit={(event) => {
          event.preventDefault()
          close()
          onMove(destination.column, destination.position)
        }}
      >
        <label htmlFor={columnId}>Column</label>
        <select
          id={columnId}
          value={destination.column}
          onChange={(event) => {
            const next = COLS.find((item) => item.id === event.target.value)
            if (next) setDestination({ column: next.id, position: 0 })
          }}
        >
          {COLS.map((item) => (
            <option key={item.id} value={item.id}>
              {item.name}
            </option>
          ))}
        </select>
        <label htmlFor={positionId}>Position</label>
        <select
          id={positionId}
          value={Math.min(destination.position, positions - 1)}
          onChange={(event) => {
            setDestination((current) => ({ ...current, position: Number(event.target.value) }))
          }}
        >
          {Array.from({ length: positions }, (_, index) => (
            <option key={index} value={index}>
              {index + 1}
            </option>
          ))}
        </select>
        <button type="submit">Move</button>
      </form>
    </details>
  )
}

export function CardBody({
  card,
  dragging = false,
  onChange,
  onGrab,
  onDelete,
  column,
  position,
  counts,
  onMove,
  onOpenMove,
}: CardBodyProps) {
  return (
    <div
      className="l14-card"
      data-done={card.done}
      data-dragging={dragging ? 'true' : undefined}
      data-card={card.id}
      onPointerDown={onGrab}
    >
      <div className="l14-rail">
        <span className="l14-code">{card.code}</span>
        <span className="l14-tag">{card.tag}</span>
        <hr />
        {onDelete && (
          <button
            className="l14-del"
            data-nodrag
            aria-label={`Delete ${card.title}`}
            onPointerDown={(e) => {
              if (e.button === 0) onDelete(e)
            }}
            onClick={(e) => {
              // A pointer deletes at its press; a click with no press count
              // is a key or assistive activation (or the library's relay).
              if (e.detail === 0) onDelete()
            }}
          >
            ✕
          </button>
        )}
      </div>
      <h3>{card.title}</h3>
      <p>{card.body}</p>
      <div className="l14-foot">
        <label className="l14-check" data-nodrag>
          <input
            type="checkbox"
            aria-label={`Done: ${card.title}`}
            checked={card.done}
            onChange={(e) => onChange({ done: e.target.checked })}
          />
          Done
        </label>
        <input
          className="l14-note"
          data-nodrag
          aria-label={`Note for ${card.title}`}
          placeholder="Add note"
          value={card.note}
          onChange={(e) => onChange({ note: e.target.value })}
        />
      </div>
      <CardMove
        card={card}
        column={column}
        position={position}
        counts={counts}
        onMove={onMove}
        onOpenMove={onOpenMove}
      />
    </div>
  )
}
