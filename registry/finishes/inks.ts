// Finish inks — text colors that read on each preset's body.
//
// Ownership: the presets own the bodies (finishes.ts). This file is copied
// into a project with them and byte-welded to the lab's reference copy by
// tests/registry/finishesPack.test.ts.

import type { FinishPreset } from './finishes'

/**
 * Text colors that read on each preset's body color, for the page's CSS:
 * `ink` for body text, `quietInk` for labels and fine print. `ink` is
 * whichever of a near-black and a near-white has more contrast on the body.
 * `quietInk` mixes it toward the body as far as keeps 7:1 on the body color
 * (WCAG 2.2 criterion 1.4.6), whose headroom keeps 4.5:1 on the lit body;
 * where even `ink` falls short of 7:1, `quietInk` is `ink`.
 */
export const inks: Readonly<Record<FinishPreset, { readonly ink: string; readonly quietInk: string }>> = /* @__PURE__ */ Object.freeze({
  'lacquer-crimson': { ink: '#f5f2ee', quietInk: '#ebdbda' },
  'lacquer-black': { ink: '#f5f2ee', quietInk: '#9c9a98' },
  'polymer-charcoal': { ink: '#f5f2ee', quietInk: '#d3d1cf' },
  'aluminum-blue': { ink: '#15181c', quietInk: '#15181c' },
  'titanium-brushed': { ink: '#15181c', quietInk: '#25272a' },
  'velvet-midnight': { ink: '#f5f2ee', quietInk: '#a9a9b1' },
  'ceramic-celadon': { ink: '#15181c', quietInk: '#23282a' },
  'foil-holographic': { ink: '#15181c', quietInk: '#3b3e42' },
  'foil-oil-slick': { ink: '#f5f2ee', quietInk: '#ebe8e5' },
  'foil-crumpled': { ink: '#15181c', quietInk: '#4f5255' },
  'paper-office': { ink: '#15181c', quietInk: '#505254' },
  'paper-kraft': { ink: '#15181c', quietInk: '#15181c' },
  'paper-cold-press': { ink: '#15181c', quietInk: '#4a4a49' },
  'rubber-black': { ink: '#f5f2ee', quietInk: '#b8b6b4' },
  'rubber-grip': { ink: '#15181c', quietInk: '#15181c' },
  'rubber-silicone': { ink: '#15181c', quietInk: '#15181c' },
  'wax-candle': { ink: '#15181c', quietInk: '#494947' },
  'wax-beeswax': { ink: '#15181c', quietInk: '#191b1d' },
  'wax-silicone': { ink: '#15181c', quietInk: '#15181c' },
  'glass-clear': { ink: '#15181c', quietInk: '#4d5153' },
  'glass-cobalt': { ink: '#f5f2ee', quietInk: '#f5f2ee' },
  'glass-frosted': { ink: '#15181c', quietInk: '#4e5155' },
  'glass-crystal': { ink: '#15181c', quietInk: '#525458' },
})