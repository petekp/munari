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
  /** Replaces `instruction` on a phone, where the header has room for two lines and some demos leave out what the other one names. */
  phoneInstruction?: string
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
    instruction: 'Select a few words, then extend the selection across several lines. With a finger, hold a word, then drag the selection’s handles.',
    phoneInstruction: 'Hold a word, then drag the selection’s handles across several lines.',
    edgeToEdge: true,
    thumbnailByHand: true,
  },
  {
    id: 'marble-hand', title: 'Chrome hand',
    headline: 'A cursor that reflects the page',
    instruction: 'Move your pointer across the page. Change the background and watch the hand’s reflection.',
    phoneInstruction: 'Drag across the page to move the hand. Change the background and watch the hand’s reflection.',
    edgeToEdge: true,
  },
  {
    id: 'knobs', title: 'Knobs',
    headline: 'Controls with a physical form',
    instruction: 'Drag a dial up or down, flip the power, drag the corner to resize, drag the top edge to move.',
    phoneInstruction: 'Drag a dial up or down, or flip the power and mirror switches.',
  },
  {
    id: 'postcard', title: 'Postcard',
    headline: 'A form printed on paper',
    instruction: 'Type your name, then lift the postcard. Add a stamp or brush a corner while it floats.',
    edgeToEdge: true,
  },
  {
    id: 'logo', title: 'Logo',
    headline: 'Letters that move between page and 3D',
    instruction: 'Switch between HTML and 3D, then try the shape and motion controls.',
    edgeToEdge: true,
  },
  {
    id: 'review-notes', title: 'Review notes',
    headline: 'Notes that stick to a 3D model',
    instruction: 'Drag your note onto the teapot by its header. Drag the wheel to turn it. Tick Resolved to peel a note off.',
  },
  {
    id: 'tear-planner', title: 'Tear-off planner',
    headline: 'A planner you tear a day from',
    instruction: 'Lift the bottom corner of today’s page. Pull through the perforation to tear the day off.',
    edgeToEdge: true,
  },
  {
    id: 'quick-settings', title: 'Quick settings',
    headline: 'A search field that keeps your setting',
    instruction: 'Adjust a slider, then pull the bottom edge up. The panel closes around your setting.',
    phoneInstruction: 'Adjust a slider. Pull the bottom edge up.',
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

/** The two-digit number a demo's plate carries, from its place in DEMOS. */
export function plateNumber(index: number): string {
  return String(index + 1).padStart(2, '0')
}

export function sourceFor(id: string): string {
  return `${SOURCE_ROOT}/tree/${SOURCE_REF}/apps/lab/src/scenes/${id}`
}
