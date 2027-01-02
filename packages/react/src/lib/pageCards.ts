// Page cards — the Surfaces that show, or can show, a card on the page.
//
// The law: a Surface on either entry joins once, when its page element mounts,
// and leaves when it goes. Nothing here runs per frame or reads the page. An
// effect that draws above the page, as an edge light's outer glow does, asks
// here which cards it must not fall on. Those Surfaces cannot each load the
// effect's code to say so, because a neighbor of a lit card may have no light.
//
// Ownership: each entry's page binding joins its Surfaces;
// primitives/surface/pageCardCuts.ts reads them, and loads with the light.

export interface PageCard {
  readonly element: HTMLElement
  /** The Surface; every part of one shares it. */
  readonly owner: unknown
  /** The canvas that draws the card in the scene. */
  readonly canvas: () => HTMLCanvasElement | null
  /** Whether the card's draw in the scene covers a glow drawn under the cards of `renderOrder`. */
  readonly covers: (renderOrder: number) => boolean
}

export const pageCards = new Set<PageCard>()
/** Run when a card joins or leaves. */
export const pageCardListeners = new Set<() => void>()

/** Incremented on every join or leave so microtask-scoped cut caches notice mid-tick membership changes. */
export let pageCardsVersion = 0

const announce = () => {
  pageCardsVersion += 1
  for (const listener of pageCardListeners) listener()
}

export function joinPageCards(card: PageCard): () => void {
  pageCards.add(card)
  announce()
  return () => {
    pageCards.delete(card)
    announce()
  }
}
