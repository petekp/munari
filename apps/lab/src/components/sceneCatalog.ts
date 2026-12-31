// Demo catalog — the one list of demos the site advertises, in the order it
// shows them. The overview's index and stage, the demo bar's previous and
// next links, and App's routes all read it, so a new demo is one entry here,
// one page in demoPages.ts (typecheck fails until it exists), and a
// thumbnail at public/thumbs/<id>.jpg (`npm run thumbs`).
// Source links follow main rather than a pinned commit, so they track the current API.

export const SOURCE_ROOT = 'https://github.com/petekp/munari'
export const SOURCE_REF = 'main'
export const GUIDE_URL = `${SOURCE_ROOT}/blob/${SOURCE_REF}/README.md#your-first-surface`
export const BROWSER_GUIDE = 'https://developer.chrome.com/blog/html-in-canvas'
// README's install: `three` pinned exactly, because npm writes a caret range
// that accepts the next minor, and Three changes its WebGPU API between minors.
export const INSTALL_SNIPPET = 'npm install @petepetrash/munari @react-three/fiber\nnpm install three@0.186.1 --save-exact'

export interface Demo {
  /** The `?scene=` value and the folder under apps/lab/src/scenes. */
  id: string
  title: string
  /** What the demo shows, as a short phrase under its thumbnail. */
  headline: string
  /** What to try first, shown beside the running demo. */
  instruction: string
  /** Replaces `instruction` on a phone, where the header has room for two lines and some demos leave out what the other one names. The home page also shows it under a tablet's phone-sized stage. */
  phoneInstruction?: string
  /** The demo needs a computer. A phone (lib/phoneWindow.ts) does not list it, and its link there says where to open it. */
  desktopOnly?: true
  /** The demo draws to the sides of a phone held sideways, and keeps its words and controls inside app.css's --safe-* insets. Without it the frame stands clear of the notch. */
  edgeToEdge?: true
  /** `npm run thumbs` skips this demo, because left alone it shows nothing to capture. Its thumbnail is a frame picked by hand. */
  thumbnailByHand?: true
}

export const DEMOS = [
  {
    id: 'genie', title: 'Genie',
    headline: 'A window that can bend',
    instruction: 'Minimize a window, or drag its title toward the dock. Try reversing direction before it arrives.',
    edgeToEdge: true,
  },
  {
    id: 'flight', title: 'Flight',
    headline: 'Drag and drop with weight',
    instruction: 'Live HTML cards. Drag one, or hold × to crumple it.',
  },
  {
    id: 'plume', title: 'Plume',
    headline: 'Words that become particles',
    instruction: 'Type anything. Each letter breaks into particles a moment after you type it.',
    edgeToEdge: true,
  },
  {
    id: 'selection', title: 'Selection',
    headline: 'Glass made from a text selection',
    instruction: 'Select words across several lines. With a finger, stroke sideways.',
    phoneInstruction: 'Stroke sideways over the words to select them. Tap to clear.',
    edgeToEdge: true,
    thumbnailByHand: true,
  },
  {
    id: 'marble-hand', title: 'Chrome hand',
    headline: 'A cursor that reflects the page',
    instruction: 'Move the pointer or change the background, and watch the reflection.',
    phoneInstruction: 'Drag across the page to move the hand. Change the background and watch the hand’s reflection.',
    edgeToEdge: true,
    desktopOnly: true,
  },
  {
    id: 'knobs', title: 'Knobs',
    headline: 'Controls with a physical form',
    instruction: 'Drag a dial, flip the power, resize by the corner, move by the top edge.',
    phoneInstruction: 'Drag a dial up or down, or flip the power and mirror switches.',
  },
  {
    id: 'logo', title: 'Logo',
    headline: 'Letters that move between page and 3D',
    instruction: 'Switch between HTML and 3D, then try the shape and motion controls.',
    edgeToEdge: true,
  },
  {
    id: 'tear-planner', title: 'Tear-off planner',
    headline: 'A planner you tear a day from',
    instruction: 'Lift the bottom corner of today’s page and pull until it tears off.',
    edgeToEdge: true,
  },
  {
    id: 'quick-settings', title: 'Quick settings',
    headline: 'Pull a live control out of search',
    instruction: 'Drag an icon out of the panel. Try another search, then drag the icon back.',
    phoneInstruction: 'Drag an icon out and back.',
    thumbnailByHand: true,
  },
  {
    id: 'console', title: 'Console',
    headline: 'A panel lit by its own fader',
    instruction: 'Drag the fader and watch the light cross the keys. Then change its color.',
  },
  {
    id: 'gallery-wall', title: 'Gallery',
    headline: 'Words that cast shadows',
    instruction: 'Drag the lamp along its rail and watch the shadows swing. Then change its color.',
  },
] as const satisfies readonly Demo[]

export type DemoId = (typeof DEMOS)[number]['id']

export function demoFor(id: string): Demo | undefined {
  if (id === 'distortion-wave') return {
    id,
    title: 'Distortion wave',
    headline: 'A wave through native controls',
    instruction: 'Press a control. Its next state arrives with the wave.',
  }
  return DEMOS.find((demo) => demo.id === id)
}

/** Whether this device runs the scene. False only for a desktopOnly demo on a phone. */
export function runsHere(id: string, isPhone: boolean): boolean {
  return !(isPhone && demoFor(id)?.desktopOnly)
}

/** The two-digit number a demo's plate carries, from its place in the list. */
export function plateNumber(index: number): string {
  return String(index + 1).padStart(2, '0')
}

export function sourceFor(id: string): string {
  return `${SOURCE_ROOT}/tree/${SOURCE_REF}/apps/lab/src/scenes/${id}`
}
