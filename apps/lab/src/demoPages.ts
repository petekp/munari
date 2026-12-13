import type { ComponentType } from 'react'
import type { DemoId } from './components/sceneCatalog'
import { lazyPage, type LazyPage } from './lib/lazyPage'

// Each advertised demo's page, keyed by its catalog id. The `satisfies`
// makes a catalog entry without a page a type error.
export const DEMO_PAGES = {
  genie: lazyPage(() => import('./scenes/genie/Genie').then(m => ({ default: m.GenieApp }))),
  flight: lazyPage(() => import('./scenes/flight/Flight').then(m => ({ default: m.FlightApp }))),
  light: lazyPage(() => import('./scenes/light/Light').then(m => ({ default: m.LightApp }))),
  plume: lazyPage(() => import('./scenes/plume/Plume').then(m => ({ default: m.PlumeApp }))),
  selection: lazyPage(() => import('./scenes/selection/Selection').then(m => ({ default: m.SelectionApp }))),
  'marble-hand': lazyPage(() => import('./scenes/marble-hand/MarbleHand').then(m => ({ default: m.MarbleHandApp }))),
  knobs: lazyPage(() => import('./scenes/knobs/Knobs').then(m => ({ default: m.KnobsApp }))),
  postcard: lazyPage(() => import('./scenes/postcard/Postcard').then(m => ({ default: m.PostcardApp }))),
  logo: lazyPage(() => import('./scenes/logo/Logo').then(m => ({ default: m.LogoApp }))),
  'review-notes': lazyPage(() => import('./scenes/review-notes/ReviewNotes').then(m => ({ default: m.ReviewNotesApp }))),
  'tear-planner': lazyPage(() => import('./scenes/tear-planner/TearPlanner').then(m => ({ default: m.TearPlannerApp }))),
  'cutaway-prototype': lazyPage(() => import('./scenes/cutaway-prototype/CutawayPrototype').then(m => ({ default: m.CutawayPrototypeApp }))),
} satisfies Record<DemoId, LazyPage<ComponentType>>
