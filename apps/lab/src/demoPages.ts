import type { ComponentType } from 'react'
import type { DemoId } from './components/sceneCatalog'
import { lazyPage, type LazyPage } from './lib/lazyPage'

// Each advertised demo's page, keyed by its catalog id. The `satisfies`
// makes a catalog entry without a page a type error.
export const DEMO_PAGES = {
  genie: lazyPage(() => import('./scenes/genie/Genie'), 'GenieApp'),
  flight: lazyPage(() => import('./scenes/flight/Flight'), 'FlightApp'),
  light: lazyPage(() => import('./scenes/light/Light'), 'LightApp'),
  plume: lazyPage(() => import('./scenes/plume/Plume'), 'PlumeApp'),
  selection: lazyPage(() => import('./scenes/selection/Selection'), 'SelectionApp'),
  'marble-hand': lazyPage(() => import('./scenes/marble-hand/MarbleHand'), 'MarbleHandApp'),
  knobs: lazyPage(() => import('./scenes/knobs/Knobs'), 'KnobsApp'),
  postcard: lazyPage(() => import('./scenes/postcard/Postcard'), 'PostcardApp'),
  logo: lazyPage(() => import('./scenes/logo/Logo'), 'LogoApp'),
  'review-notes': lazyPage(() => import('./scenes/review-notes/ReviewNotes'), 'ReviewNotesApp'),
  'tear-planner': lazyPage(() => import('./scenes/tear-planner/TearPlanner'), 'TearPlannerApp'),
  'cutaway-prototype': lazyPage(() => import('./scenes/cutaway-prototype/CutawayPrototype'), 'CutawayPrototypeApp'),
} satisfies Record<DemoId, LazyPage<ComponentType>>
