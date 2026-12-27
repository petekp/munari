// Page copy sync — keeps a root Surface's copies level with its live content.
//
// The law: while the page holds the content, the capture root holds its copy.
// While the scene holds it, the hidden placeholder in the page slot does. A
// change to the content updates whichever is in use. While the code that
// styles copies by id and name loads (copiedNameHold.ts), the page keeps the
// content, and a placeholder already in the page stays as it is.
//
// The fault, 2026-12-23: content in the scene swapped a sizing class for an id
// with the same rules. The placeholder was rebuilt before the code had loaded,
// so it shrank, and the text below the Surface jumped up and back.
//
// Ownership: this module decides when a copy is rebuilt. surfacePageSnapshot.ts
// builds it, and Surface.tsx moves the content.

import { useLayoutEffect, type RefObject } from 'react'
import { holdCopiedNames, type CopiedNameHold } from '../copiedNameHold'
import { watchPageCopyChanges } from './pageCopyChanges'
import { installHeldCopy, rebuildPlaceholder, snapshotPageContent, unsupportedSnapshot, type PlaceholderCopy } from './surfacePageSnapshot'
import type { PartReport } from './surfaceHtmlSupport'

interface PageCopySync {
  readonly page: HTMLElement | null
  readonly liveRoot: HTMLElement | null
  readonly captureRoot: HTMLElement | null
  readonly placeholder: RefObject<PlaceholderCopy | null>
  /** The key of the copy the capture root holds. */
  readonly heldKey: RefObject<string | null>
  readonly refreshContentRef: RefObject<(() => void) | null>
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

export function usePageCopySync({ page, liveRoot, captureRoot, placeholder, heldKey, refreshContentRef, names, setReport }: PageCopySync): void {
  useLayoutEffect(() => {
    if (!page || !liveRoot || !captureRoot) return
    const hold = holdCopiedNames(liveRoot, () => changed())
    names.current = hold
    const sync = (force: boolean, scrolled = false) => {
      const unsupported = unsupportedSnapshot(liveRoot)
      if (!unsupported && !scrolled) groupInsetFields(liveRoot)
      const loading = hold.update()
      // The page keeps the content until its rules can style the copy a lift shows.
      const preparing = loading && liveRoot.parentElement === page
      setReport(unsupported ?? (preparing ? 'preparing' : null))
      if (liveRoot.parentElement === page) {
        const held = snapshotPageContent(liveRoot, unsupported)
        if (!force && held.key === heldKey.current) return
        heldKey.current = held.key
        // A source that is not `live` declines a paint unless one is owed
        // (htmlInCanvas.ts onpaint), so installing the copy does not
        // capture it; useSurfaceRefresh() or input does.
        installHeldCopy(liveRoot, captureRoot, held)
      } else if (placeholder.current && !scrolled && !loading) placeholder.current = rebuildPlaceholder(liveRoot, placeholder.current, unsupported, force)
    }
    // The key describes the copy installed in the previous capture root. A
    // remount under `<Activity>` builds a new, empty root, so install again.
    heldKey.current = null
    const changed = (scrolled?: boolean) => sync(false, scrolled)
    const refreshed = () => sync(true)
    refreshContentRef.current = refreshed
    changed()
    const stopWatching = watchPageCopyChanges(liveRoot, changed)
    return () => {
      if (refreshContentRef.current === refreshed) refreshContentRef.current = null
      stopWatching()
      for (const field of liveRoot.querySelectorAll(`[${INSET_FIELD}]`)) field.removeAttribute(INSET_FIELD)
      if (names.current === hold) names.current = null
      hold.release()
    }
  }, [page, liveRoot, captureRoot, placeholder, heldKey, refreshContentRef, names, setReport])
}
