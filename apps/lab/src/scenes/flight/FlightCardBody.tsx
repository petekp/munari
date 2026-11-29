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
    body: 'Flick it into the other column, or hold ✕ and toss the wad away.',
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
  onChange: (patch: Partial<Card>) => void
  onGrab?: (e: React.PointerEvent<HTMLDivElement>) => void
  onDelete?: (e?: React.PointerEvent<HTMLButtonElement>) => void
  column: ColId
  position: number
  counts: Record<ColId, number>
  onMove: (column: ColId, position: number) => void
  onOpenMove: (request: { open: () => void; cancel: () => void }) => 'open' | 'deferred' | 'blocked'
  idSuffix?: string
}

function CardMove({
  card,
  column,
  position,
  counts,
  onMove,
  onOpenMove,
  idSuffix = '',
}: Pick<CardBodyProps, 'card' | 'column' | 'position' | 'counts' | 'onMove' | 'onOpenMove' | 'idSuffix'>) {
  const disclosure = useRef<HTMLDetailsElement>(null)
  const summary = useRef<HTMLElement>(null)
  const pendingOpen = useRef<(() => void) | null>(null)
  const [destination, setDestination] = useState({ column, position })
  const columnId = `flight-column-${card.id}${idSuffix}`
  const positionId = `flight-position-${card.id}${idSuffix}`

  const close = () => {
    pendingOpen.current = null
    if (disclosure.current) disclosure.current.open = false
    summary.current?.focus({ preventScroll: true })
  }

  useEffect(() => {
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !disclosure.current?.contains(event.target)) {
        pendingOpen.current = null
        if (disclosure.current) disclosure.current.open = false
      }
    }
    document.addEventListener('pointerdown', outside)
    return () => {
      pendingOpen.current = null
      document.removeEventListener('pointerdown', outside)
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
      <form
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
  onChange,
  onGrab,
  onDelete,
  column,
  position,
  counts,
  onMove,
  onOpenMove,
  idSuffix,
}: CardBodyProps) {
  return (
    <div
      className="l14-card"
      data-done={card.done}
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
            aria-label="Delete card"
            onPointerDown={(e) => {
              if (e.button === 0) onDelete(e)
            }}
            onClick={() => onDelete()}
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
            checked={card.done}
            onChange={(e) => onChange({ done: e.target.checked })}
          />
          Done
        </label>
        <input
          className="l14-note"
          data-nodrag
          aria-label="Note"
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
        idSuffix={idSuffix}
      />
    </div>
  )
}
