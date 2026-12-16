// Flight board card data, accessible Move disclosure menu, and shared CardBody —
// rendered identically on the page slot and inside the offscreen WebGPU capture.

import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import './flightDelete.css'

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

// How long after a release its click can still arrive. A browser holds a
// tap's click up to 300 ms only on a page that can zoom by double tap; this
// page's device-width viewport cannot, so a tap's click arrives well inside it.
export const TAP_CLICK_WAIT_MS = 300

export const COLS: { id: ColId; name: string }[] = [
  { id: 'queue', name: 'Queue' },
  { id: 'today', name: 'Today' },
]

// One thing to try per card. c1 starts with a note so the first card a visitor
// drags shows its note riding along; c8 starts done so the board shows the done
// style.
export const SEED: Card[] = [
  {
    id: 'c1',
    code: '01',
    tag: 'drag',
    title: 'Drag me by my title',
    body: 'Drop me in Today. The other cards make room while you carry me.',
    note: 'I ride along',
    done: false,
  },
  {
    id: 'c2',
    code: '02',
    tag: 'flick',
    title: 'Flick me across',
    body: 'Let go mid-swing, and I land in the column you aimed at.',
    note: '',
    done: false,
  },
  {
    id: 'c3',
    code: '03',
    tag: 'float',
    title: 'Tap to float me',
    body: 'A tap on my title lifts me into the air. Tap anywhere else, or press Escape, to set me down.',
    note: '',
    done: false,
  },
  {
    id: 'c4',
    code: '04',
    tag: 'live',
    title: 'Type while I float',
    body: 'Tap my title, then write in my note. I’m still a real web page up there.',
    note: '',
    done: false,
  },
  {
    id: 'c5',
    code: '05',
    tag: 'crumple',
    title: 'Crumple me',
    body: 'Hold ✕ until I ball up, then throw the wad off the board.',
    note: '',
    done: false,
  },
  {
    id: 'c6',
    code: '06',
    tag: 'weight',
    title: 'Swing me around',
    body: 'Drag me fast. I bend against the air, then settle flat when I land.',
    note: '',
    done: false,
  },
  {
    id: 'c7',
    code: '07',
    tag: 'juggle',
    title: 'Throw two at once',
    body: 'Grab me while another card is still landing.',
    note: '',
    done: false,
  },
  {
    id: 'c8',
    code: '08',
    tag: 'keys',
    title: 'Move me without dragging',
    body: 'Open Move to pick a column and a spot. It works from the keyboard too.',
    note: '',
    done: true,
  },
]

export function seedCards(): Record<string, Card> {
  return Object.fromEntries(SEED.map((card) => [card.id, card]))
}

export const START = {
  queue: ['c1', 'c2', 'c3', 'c4'],
  today: ['c5', 'c6', 'c7', 'c8'],
} satisfies Record<ColId, string[]>

/** The Move panel's request to open, which can wait for airborne cards to land. */
export interface MoveOpenRequest {
  readonly open: () => void
  readonly cancel: () => void
}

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
  onOpenMove: (request: MoveOpenRequest) => 'open' | 'deferred' | 'blocked'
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
  // A deferred panel opens after other cards land, which can move this card,
  // so it reads the card's place when it opens.
  const place = useRef({ column, position })
  useLayoutEffect(() => {
    place.current = { column, position }
  }, [column, position])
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
    // inside the panel drops it. A finger drags only by the title, so its
    // press elsewhere on this card waits for its release like any other, and
    // a press the browser turns into a scroll (pointercancel) closes nothing:
    // the panel closing would pull the page out from under the scroll.
    const outside = (event: PointerEvent) => {
      const target = event.target
      if (!(target instanceof Node) || event.button !== 0) return
      if (details.contains(target)) {
        stopWaiting()
        return
      }
      if (!details.open) return
      const startsDrag = event.pointerType === 'mouse' || (target instanceof Element && Boolean(target.closest('.l14-card h3')))
      if (startsDrag && details.closest('.l14-card')?.contains(target)) {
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
        if (up.type === 'pointercancel' && up.pointerType !== 'mouse') {
          stopWaiting()
          return
        }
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
    // A press anywhere else drops a Move still waiting to open. It listens as
    // the press bubbles: the canvas gate claims a press on a card in the scene
    // at document capture and relays it to the control under it, so a second
    // press on this Move during the card's flight home arrives here inside the
    // panel and cancels the wait, rather than as a press on the canvas.
    const dropWaitingOpen = (event: PointerEvent) => {
      if (event.target instanceof Node && !details.contains(event.target)) pendingOpen.current = null
    }
    document.addEventListener('pointerdown', outside, true)
    document.addEventListener('pointerdown', dropWaitingOpen)
    details.addEventListener('toggle', onToggle)
    window.addEventListener('blur', stopWaiting)
    return () => {
      pendingOpen.current = null
      stopWaiting()
      document.removeEventListener('pointerdown', outside, true)
      document.removeEventListener('pointerdown', dropWaitingOpen)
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
          setDestination(place.current)
          const open = () => {
            if (pendingOpen.current !== open || !disclosure.current) return
            pendingOpen.current = null
            // Focus taken elsewhere during the wait, as by Tab, means the
            // user moved on: the panel stays shut rather than pulling focus back.
            const focused = document.activeElement
            if (focused && focused !== document.body && !disclosure.current.contains(focused)) return
            setDestination(place.current)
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
              // A pointer's press starts the delete (deleteCard in
              // Flight.tsx), the library's relay of an airborne press too.
              // A trusted click with no press count is a key or assistive
              // activation. The relay's click also has none, and it follows
              // a press that may have just called the delete off.
              if (e.detail === 0 && e.nativeEvent.isTrusted) onDelete()
            }}
            onKeyDown={(e) => {
              // A held Enter repeats its click. Focus moves to the next ✕
              // after a delete, so the repeat would go on deleting cards.
              if (e.repeat) e.preventDefault()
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
