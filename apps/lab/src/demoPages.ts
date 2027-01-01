import type { ComponentType } from 'react'
import type { DemoId } from './components/sceneCatalog'
import { lazyPage, type LazyPage } from './lib/lazyPage'

// Each advertised demo's page, keyed by its catalog id. The `satisfies`
// makes a catalog entry without a page a type error.
export const DEMO_PAGES = {
  genie: lazyPage(() => import('./scenes/genie/Genie'), 'GenieApp'),
  'liquid-calendar': lazyPage(() => import('./scenes/liquid-calendar/LiquidCalendar'), 'LiquidCalendarApp'),
  flight: lazyPage(() => import('./scenes/flight/Flight'), 'FlightApp'),
  plume: lazyPage(() => import('./scenes/plume/Plume'), 'PlumeApp'),
  selection: lazyPage(() => import('./scenes/selection/Selection'), 'SelectionApp'),
  'marble-hand': lazyPage(() => import('./scenes/marble-hand/MarbleHand'), 'MarbleHandApp'),
  knobs: lazyPage(() => import('./scenes/knobs/Knobs'), 'KnobsApp'),
  logo: lazyPage(() => import('./scenes/logo/Logo'), 'LogoApp'),
  'tear-planner': lazyPage(() => import('./scenes/tear-planner/TearPlanner'), 'TearPlannerApp'),
  'quick-settings': lazyPage(() => import('./scenes/quick-settings/QuickSettings'), 'QuickSettingsApp'),
  console: lazyPage(() => import('./scenes/console/Console'), 'ConsoleApp'),
} satisfies Record<DemoId, LazyPage<ComponentType>>
