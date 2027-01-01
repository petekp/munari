// Plume letters — the capture the grains take their ink from: a sheet with one
// picture of each letter, or the whole text where a letter's shape depends on
// its neighbours (plumeLettersLaw.ts).
//
// The law: typing a letter the sheet already holds changes nothing in the
// capture, so it costs no copy on either engine. The first copy holds only the
// letters on the page. The common ones join it once that copy is on show, while
// the opening text still holds.
//
// A capture that fails is not tried again until its content changes, and a key
// for a letter on the sheet changes nothing. So a failed one starts over after
// RETRY_MS, or every letter would stay on the page.
//
// A taller sheet moves every letter in the texture before the next copy is
// taken. `PicturesNow` carries the sheet's height, so a letter waits for a copy
// of that height.
//
// Ownership: this file owns what is captured. plumeParticles.tsx reads the
// frames, and plumeNodes.ts owns how grains move.

import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { CaptureContent, useCaptureStatus, type CaptureHandle } from '@petepetrash/munari'
import { PlumeCopy, type PlumeStyle } from './plumeCopy'
import type { TimedUnit } from './plumeLaw'
import { letterName, lettersWith, releasesByLetter, sheetRoom } from './plumeLettersLaw'
import type { StageBox } from './plumeParticles'
import { CAPTURE_TUNING_KEYS, type PlumeTuning } from './plumeTuning'

/** What a picture must match for a letter to leave from it. */
export interface PicturesNow {
  /** Names the type on the page. */
  readonly edition: string
  /** The sheet's height in CSS px, or null before it is laid out. */
  readonly height: number | null
}

export interface LetterPictures {
  readonly edition: string
  /** Written as the page changes. Props reach the canvas's own React root a frame later. */
  readonly now: React.RefObject<PicturesNow>
}

/** Counts the fonts that arrive, so that each one names a new edition of the pictures. */
function useFontArrivals(): number {
  const [arrivals, setArrivals] = useState(0)
  useEffect(() => {
    const awaited = new WeakSet<FontFace>()
    let isMounted = true
    const count = () => { if (isMounted) setArrivals((known) => known + 1) }
    const awaitFaces = () => {
      for (const face of document.fonts) {
        if (face.status === 'loaded' || awaited.has(face)) continue
        awaited.add(face)
        face.loaded.then(count, () => {})
      }
    }
    awaitFaces()
    document.fonts.addEventListener('loading', awaitFaces)
    return () => {
      isMounted = false
      document.fonts.removeEventListener('loading', awaitFaces)
    }
  }, [])
  return arrivals
}

export function useLetterPictures(tuning: PlumeTuning, box: StageBox | null): LetterPictures {
  const arrivals = useFontArrivals()
  const edition = [...CAPTURE_TUNING_KEYS.map((key) => tuning[key]), box?.fontSize, arrivals].join('/')
  const now = useRef<PicturesNow>({ edition, height: null })
  useLayoutEffect(() => { now.current = { ...now.current, edition } }, [edition])
  return { edition, now }
}

const RETRY_MS = 1000

interface PlumeInkProps {
  readonly capture: CaptureHandle
  readonly box: StageBox
  readonly value: string
  readonly units: readonly TimedUnit[]
  readonly scrollTop: number
  readonly tuning: PlumeTuning
  readonly pictures: LetterPictures
  readonly typeStyle: PlumeStyle
}

export function PlumeInk({ capture, box, value, units, scrollTop, tuning, pictures, typeStyle }: PlumeInkProps) {
  const { status } = useCaptureStatus(capture)
  const isCopied = status === 'ready'
  const hasFailed = status === 'error'
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    if (!hasFailed) return
    const retry = setTimeout(() => setAttempt((count) => count + 1), RETRY_MS)
    return () => clearTimeout(retry)
  }, [hasFailed])
  const [letters, setLetters] = useState<readonly string[]>([])
  const [sheetHeight, setSheetHeight] = useState(box.height)
  const room = sheetRoom(box.fontSize, tuning.lineHeight, window.devicePixelRatio)
  const next = releasesByLetter(value, tuning) ? lettersWith(letters, units.map((unit) => unit.text), isCopied, room.letters) : null
  if (next && next !== letters) setLetters(next)
  return (
    <CaptureContent key={attempt} capture={capture} size={next ? [room.width, sheetHeight] : [box.width, box.height]} live>
      {next
        ? <LetterSheet letters={next} width={room.width} pictures={pictures} typeStyle={typeStyle} onHeight={setSheetHeight} />
        : <PlumeCopy value={value} units={units} scrollTop={scrollTop} capture typeStyle={typeStyle} />}
    </CaptureContent>
  )
}

function LetterSheet({ letters, width, pictures: { edition, now }, typeStyle, onHeight }: {
  readonly letters: readonly string[]
  readonly width: number
  readonly pictures: LetterPictures
  readonly typeStyle: PlumeStyle
  readonly onHeight: (height: number) => void
}) {
  const sheet = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const element = sheet.current
    if (!element) return
    // plume.css gives a cell whole pixels, but a letter wider than that stretches it.
    for (const cell of element.children) {
      if (!(cell instanceof HTMLElement) || cell.style.width !== '') continue
      const width = parseFloat(getComputedStyle(cell).width)
      if (width % 1 !== 0) cell.style.width = `${Math.ceil(width)}px`
    }
    const measure = () => {
      const height = element.offsetHeight
      if (height === 0) return
      now.current = { ...now.current, height }
      onHeight(height)
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [letters, now, onHeight])
  return (
    <div ref={sheet} className="plume-letters plume-copy" style={{ ...typeStyle, width }} aria-hidden>
      {letters.map((text) => (
        <span key={letterName(edition, text)} className="plume-letters__cell">
          <span data-munari-anchor={letterName(edition, text)}>{text}</span>
        </span>
      ))}
    </div>
  )
}
