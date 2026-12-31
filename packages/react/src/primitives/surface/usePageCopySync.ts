// Page copy sync — keeps a root Surface's copies level with its live content.
//
// The law: while the page holds the content, the capture root holds its copy.
// While the scene holds it, the hidden placeholder in the page slot does. A
// change to the content updates whichever is in use. While the code that
// styles copies by id and name loads (copiedNameHold.ts), the page keeps the
// content, and a placeholder already in the page stays as it is until it is
// copied again.
//
// The fault, 2026-12-23: content in the scene swapped a sizing class for an id
// with the same rules. The placeholder was rebuilt before the code had loaded,
// so it shrank, and the text below the Surface jumped up and back.
//
// Ownership: this module decides when a copy is updated, and whether the
// content is still one a copy can hold. pageCopy.ts updates it, and
// Surface.tsx moves the content.

import { useLayoutEffect, type RefObject } from 'react'
import { holdCopiedNames, type CopiedNameHold } from '../copiedNameHold'
import { watchPageCopyChanges } from './pageCopyChanges'
import { clonedByUpdate, installPageCopy, scrollPageCopy, updatePageCopy, type PageCopy } from './pageCopy'
import { holdPageCopy, unsupportedSnapshot } from './surfacePageSnapshot'
import type { PartReport } from './surfaceHtmlSupport'
import type { SurfaceRefusalCode } from './surfaceStatus'

interface PageCopySync {
  readonly page: HTMLElement | null
  readonly liveRoot: HTMLElement | null
  readonly captureRoot: HTMLElement | null
  /** The hidden copy in the page slot while the scene holds the content. */
  readonly placeholder: RefObject<PageCopy | null>
  /** The copy in the capture root while the page holds the content. */
  readonly held: RefObject<PageCopy | null>
  readonly refreshContentRef: RefObject<(() => void) | null>
  /** Updates the copy for changes the browser has yet to report. */
  readonly levelCopyRef: RefObject<(() => void) | null>
  /** Holds the page's rules for the content while it is mounted. */
  readonly names: RefObject<CopiedNameHold | null>
  setReport(report: PartReport): void
}

const INSET_FIELD = 'data-munari-inset-field'

function groupInsetFields(root: HTMLElement): void {
  const fields = root.querySelectorAll('input, textarea')
  const changed: Element[] = []
  for (const field of fields) {
    const inset = getComputedStyle(field).borderStyle === 'inset'
    if (field.hasAttribute(INSET_FIELD) !== inset) changed.push(field)
  }
  for (const field of changed) field.toggleAttribute(INSET_FIELD)
}

export function usePageCopySync({ page, liveRoot, captureRoot, placeholder, held, refreshContentRef, levelCopyRef, names, setReport }: PageCopySync): void {
  useLayoutEffect(() => {
    if (!page || !liveRoot || !captureRoot) return
    const changes = watchPageCopyChanges(liveRoot, (scrolled) => sync({ scrolled }))
    const hold = holdCopiedNames(liveRoot, () => sync())
    names.current = hold
    let unsupported: SurfaceRefusalCode | null = null
    // The placeholder missed a change, so it takes a new copy rather than the next change.
    let behind = false
    const updateCapture = (records: readonly MutationRecord[], force: boolean) => {
      behind = false
      // A source that is not `live` declines a paint unless one is owed
      // (htmlInCanvas.ts onpaint), so updating the copy does not
      // capture it; useSurfaceRefresh() or input does.
      const emptied = unsupported !== null && held.current === null && captureRoot.hasChildNodes()
      if (held.current && !unsupported) updatePageCopy(held.current, records, force)
      else if (!emptied) held.current = holdPageCopy(liveRoot, captureRoot, unsupported)
    }
    const updatePlaceholder = (records: readonly MutationRecord[], force: boolean, loading: boolean) => {
      if (!placeholder.current) return
      if (unsupported || loading) behind = true
      else if (behind) {
        placeholder.current = installPageCopy(liveRoot, 'placeholder', page, placeholder.current)
        behind = false
      } else updatePageCopy(placeholder.current, records, force)
    }
    const checkContent = (records: readonly MutationRecord[], force: boolean, onPage: boolean) => {
      const current = onPage ? held.current : behind ? null : placeholder.current
      // With no current copy to update, the next one clones every element, so every element is checked.
      const checksAll = !current || force || records.some(({ type }) => type === 'childList')
      return unsupportedSnapshot(liveRoot, checksAll ? undefined : clonedByUpdate(liveRoot, records))
    }
    const sync = ({ force = false, scrolled }: { force?: boolean; scrolled?: Element } = {}) => {
      const onPage = liveRoot.parentElement === page
      const reported = changes.take()
      // The placeholder carries no scroll offsets.
      if (scrolled && !onPage && reported.length === 0) return
      unsupported = checkContent(reported, force, onPage)
      const scrolledCopy = onPage && !unsupported ? held.current : null
      if (scrolled && scrolledCopy) {
        scrollPageCopy(scrolledCopy, scrolled)
        if (reported.length === 0) return
      }
      if (!unsupported) groupInsetFields(liveRoot)
      // Grouping writes to the content too.
      const records = reported.concat(changes.take())
      const loading = hold.update()
      // The page keeps the content until its rules can style the copy a lift shows.
      const preparing = loading && onPage
      setReport(unsupported ?? (preparing ? 'preparing' : null))
      if (onPage) updateCapture(records, force)
      else updatePlaceholder(records, force, loading)
    }
    // The copy went into the previous capture root. A remount under
    // `<Activity>` builds a new, empty root, so make another.
    held.current = null
    const refreshed = () => sync({ force: true })
    refreshContentRef.current = refreshed
    const levelled = () => { if (changes.pending()) sync() }
    levelCopyRef.current = levelled
    sync()
    return () => {
      if (refreshContentRef.current === refreshed) refreshContentRef.current = null
      if (levelCopyRef.current === levelled) levelCopyRef.current = null
      changes.stop()
      for (const field of liveRoot.querySelectorAll(`[${INSET_FIELD}]`)) field.removeAttribute(INSET_FIELD)
      if (names.current === hold) names.current = null
      hold.release()
    }
  }, [page, liveRoot, captureRoot, placeholder, held, refreshContentRef, levelCopyRef, names, setReport])
}
