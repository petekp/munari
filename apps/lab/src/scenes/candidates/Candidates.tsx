// Candidates — seven prototypes of one question, on one bench.
//
// `copy` runs directly on `@petepetrash/munari/gpu` (zero Three.js); the
// remaining bench studies load `CandidatesThreeBench` lazily.

import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react'
import { CandidateCopy } from './CandidateCopy'
import { CandidateTweaks } from './CandidateTweaks'
import './candidates.css'
import './candidatesPhone.css'

const CandidatesThreeBench = lazy(() =>
  import('./CandidatesThreeBench').then((m) => ({ default: m.CandidatesThreeBench })),
)

const CANDIDATES = [
  { id: 'ripple', label: 'Ripple', blurb: 'a press that ripples through a control' },
  { id: 'billow', label: 'Billow', blurb: 'the same press on one button' },
  { id: 'unroll', label: 'Unroll', blurb: 'a menu wound on a roll' },
  { id: 'dissolve', label: 'Dissolve', blurb: 'a card as its own pixels' },
  { id: 'analyze', label: 'Analyze', blurb: 'the paragraph being read turns to glass' },
  { id: 'copy', label: 'Copy', blurb: 'the copy goes to the cursor' },
  { id: 'delete', label: 'Delete', blurb: 'melt, shatter, peel' },
] as const

type CandidateId = (typeof CANDIDATES)[number]['id']

const IDS = new Set<string>(CANDIDATES.map((c) => c.id))

function isCandidateId(value: string | null): value is CandidateId {
  return value !== null && IDS.has(value)
}

function readCandidate(): CandidateId {
  const q = new URLSearchParams(window.location.search).get('candidate')
  return isCandidateId(q) ? q : 'ripple'
}

export function CandidatesApp() {
  const [id, setId] = useState<CandidateId>(readCandidate)

  const select = useCallback((next: CandidateId) => {
    const url = new URL(window.location.href)
    url.searchParams.set('scene', 'candidates')
    url.searchParams.set('candidate', next)
    window.history.pushState(null, '', url)
    setId(next)
  }, [])

  useEffect(() => {
    const pop = () => setId(readCandidate())
    window.addEventListener('popstate', pop)
    return () => window.removeEventListener('popstate', pop)
  }, [])

  // On a phone the studies are a row of tabs wider than the screen.
  const rail = useRef<HTMLElement>(null)
  useEffect(() => {
    rail.current?.querySelector('[data-on]')?.scrollIntoView({ block: 'nearest', inline: 'center' })
  }, [id])

  const current = CANDIDATES.find((c) => c.id === id) ?? CANDIDATES[0]

  return (
    <div className="cand-app">
      {current.id === 'copy' ? (
        <CandidateCopy key="copy" />
      ) : (
        <Suspense fallback={null}>
          <CandidatesThreeBench id={current.id} />
        </Suspense>
      )}

      <nav ref={rail} className="cand-rail" aria-label="candidates">
        {CANDIDATES.map((c) => (
          <button
            key={c.id}
            type="button"
            data-on={c.id === id || undefined}
            aria-current={c.id === id ? 'page' : undefined}
            onClick={() => select(c.id)}
          >
            <strong>{c.label}</strong>
            <span>{c.blurb}</span>
          </button>
        ))}
      </nav>

      <CandidateTweaks id={id} />
    </div>
  )
}
