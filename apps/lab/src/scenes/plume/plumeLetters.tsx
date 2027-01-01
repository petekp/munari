// Plume letters — the capture the grains take their ink from: a sheet with one
// picture of each letter, or the whole text where a letter's shape depends on
// its neighbours (plumeLettersLaw.ts).
//
// The law: typing a letter the sheet already holds changes nothing in the
// capture, so it costs no copy on either engine. The first copy holds only the
// letters on the page. The common ones join it once that copy is on show, while
// the opening text still holds.
//
// Ownership: this file owns what is captured. plumeParticles.tsx reads the
// frames, and plumeNodes.ts owns how grains move.

import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { CaptureContent, useCaptureStatus, type CaptureHandle } from '@petepetrash/munari'
import { PlumeCopy, type PlumeStyle } from './plumeCopy'
import type { TimedUnit } from './plumeLaw'
import { letterName, lettersWith, releasesByLetter } from './plumeLettersLaw'
import type { StageBox } from './plumeParticles'
import { CAPTURE_TUNING_KEYS, type PlumeTuning } from './plumeTuning'

/** Names the type on the page. It changes when a picture made before would no longer match. */
export function useTypeEdition(tuning: PlumeTuning, box: StageBox | null): string {
  const [fontLoads, setFontLoads] = useState(0)
  useEffect(() => {
    const count = () => setFontLoads((loads) => loads + 1)
    document.fonts.addEventListener('loadingdone', count)
    return () => document.fonts.removeEventListener('loadingdone', count)
  }, [])
  return [...CAPTURE_TUNING_KEYS.map((key) => tuning[key]), box?.fontSize, fontLoads].join('/')
}

interface PlumeInkProps {
  readonly capture: CaptureHandle
  readonly box: StageBox
  readonly value: string
  readonly units: readonly TimedUnit[]
  readonly scrollTop: number
  readonly tuning: PlumeTuning
  readonly edition: string
  readonly typeStyle: PlumeStyle
}

export function PlumeInk({ capture, box, value, units, scrollTop, tuning, edition, typeStyle }: PlumeInkProps) {
  const isCopied = useCaptureStatus(capture).status === 'ready'
  const [letters, setLetters] = useState<readonly string[]>([])
  const [sheetHeight, setSheetHeight] = useState(box.height)
  const next = releasesByLetter(value, tuning) ? lettersWith(letters, units.map((unit) => unit.text), isCopied) : null
  if (next && next !== letters) setLetters(next)
  return (
    <CaptureContent capture={capture} size={[box.width, next ? sheetHeight : box.height]} live>
      {next
        ? <LetterSheet letters={next} edition={edition} typeStyle={typeStyle} onHeight={setSheetHeight} />
        : <PlumeCopy value={value} units={units} scrollTop={scrollTop} capture typeStyle={typeStyle} />}
    </CaptureContent>
  )
}

function LetterSheet({ letters, edition, typeStyle, onHeight }: {
  readonly letters: readonly string[]
  readonly edition: string
  readonly typeStyle: PlumeStyle
  readonly onHeight: (height: number) => void
}) {
  const sheet = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const element = sheet.current
    if (!element) return
    const observer = new ResizeObserver(() => onHeight(Math.max(1, element.offsetHeight)))
    observer.observe(element)
    return () => observer.disconnect()
  }, [onHeight])
  return (
    <div ref={sheet} className="plume-letters plume-copy" style={typeStyle} aria-hidden>
      {letters.map((text) => (
        <span key={letterName(edition, text)} className="plume-letters__cell">
          <span data-munari-anchor={letterName(edition, text)}>{text}</span>
        </span>
      ))}
    </div>
  )
}
