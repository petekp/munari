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
export const INSTALL_SNIPPET = 'npm install @petepetrash/munari'

export interface Demo {
  /** The `?scene=` value and the folder under apps/lab/src/scenes. */
  id: string
  /** The effect's name, not the sample content's. */
  title: string
  /** The detail of the effect to look at, under its thumbnail. */
  headline: string
  /** What to try first, shown beside the running demo. */
  instruction: string
  /** Replaces `instruction` on a phone, where the header has room for two lines and some demos leave out what the other one names. The home page also shows it under a tablet's phone-sized stage. */
  phoneInstruction?: string
  /** Where a reader could put the effect in their own interface. The home page shows it under the instruction. */
  use?: string
  /** The demo needs a computer. A phone (lib/phoneWindow.ts) does not list it, and its link there says where to open it. */
  desktopOnly?: true
  /** The demo draws to the sides of a phone held sideways, and keeps its words and controls inside app.css's --safe-* insets. Without it the frame stands clear of the notch. */
  edgeToEdge?: true
  /** `npm run thumbs` skips this demo, because left alone it shows nothing to capture. Its thumbnail is a frame picked by hand. */
  thumbnailByHand?: true
}

export const DEMOS = [
  {
    id: 'genie', title: 'Genie effect',
    headline: 'The real window pours into the dock; text stays text',
    instruction: 'Type in the form, pull the title bar straight down, then pull it back before the dock.',
    phoneInstruction: 'Pull the title bar straight down toward the dock, then pull it back up.',
    use: 'Use it to minimize a chat, file an item into a folder, or close a mini player.',
    edgeToEdge: true,
  },
  {
    id: 'liquid-calendar', title: 'Liquid glass',
    headline: 'Blocks flow into one when they touch, then part again',
    instruction: 'Push two blocks together, then pull them apart. Push an edge in until it becomes a drop.',
    phoneInstruction: 'Push two blocks together, then pull them apart. Press empty space to add.',
    use: 'Use it for a tab pill, a floating toolbar, or toasts that merge into a stack.',
  },
  {
    id: 'flight', title: 'Paper physics',
    headline: 'Held by a corner, each card swings around that point',
    instruction: 'Grab a card by a corner, swing it, then flick it. Hold × to crumple one and throw it.',
    phoneInstruction: 'Drag a card by its title and flick it. Hold × to crumple one and throw it.',
    use: 'Use it for sortable cards, swipe-away toasts, or a draggable video window.',
  },
  {
    id: 'plume', title: 'Ink smoke',
    headline: 'Browser editing stays intact as letters turn to smoke',
    instruction: 'Type a line, click in the middle and edit it, then sweep the pointer through the smoke.',
    phoneInstruction: 'Type a line, then tap the middle and edit. Older letters keep their timing.',
    use: 'Use it for disappearing messages, a removed tag, or a cleared search field.',
    edgeToEdge: true,
  },
  {
    id: 'selection', title: 'Glass selection',
    headline: 'Across several lines, the glass joins into one piece',
    instruction: 'Select across several lines, then move the pointer. It’s the light on the glass.',
    phoneInstruction: 'Stroke sideways across several lines to join the glass. Tap to clear.',
    use: 'Use it for article highlights, search matches, or the selected item in a menu.',
    edgeToEdge: true,
    thumbnailByHand: true,
  },
  {
    id: 'marble-hand', title: 'Chrome cursor',
    headline: 'Polished chrome mirrors the page’s real HTML controls',
    instruction: 'Pass over the headings, switch the background, and check the reflection in the hand.',
    use: 'Use it for a metal button, a logo that mirrors its page, or a 3D product shot.',
    edgeToEdge: true,
    desktopOnly: true,
  },
  {
    id: 'knobs', title: 'Metal dials',
    headline: 'Under every metal dial sits a normal HTML slider',
    instruction: 'Drag a dial up or down through its stops. Turn Hue and the metal takes on the color.',
    phoneInstruction: 'Drag a dial up or down through its stops, then flip a switch.',
    use: 'Use it for a volume dial, a timer, a thermostat, or a settings panel.',
  },
  {
    id: 'logo', title: '3D type',
    headline: 'Depth is traced from real letterforms, holes included',
    instruction: 'Press 3D, then HTML before it finishes. The letters turn back without losing their hop.',
    phoneInstruction: 'Tap 3D, then HTML before it finishes. The letters turn back mid-hop.',
    use: 'Use it for a hero headline, a loading wordmark, a badge, or a big counter.',
    edgeToEdge: true,
  },
  {
    id: 'tear-planner', title: 'Paper tear',
    headline: 'The perforation gives only as far as you pull',
    instruction: 'Pull the bottom-right corner, stop halfway and hold, then pull fast to tear it off.',
    phoneInstruction: 'Pull the bottom-right corner, stop halfway, then pull fast to tear it off.',
    use: 'Use it for a coupon, a ticket stub, onboarding cards, or a changelog note.',
    edgeToEdge: true,
  },
  {
    id: 'quick-settings', title: 'Glass pop-out',
    headline: 'Pull an icon out and the glass stretches, then lets go',
    instruction: 'Drag an icon out until the glass neck parts, use the new control, then drag it back.',
    phoneInstruction: 'Drag an icon out until the glass parts, use it, then drag it back.',
    use: 'Use it for a command palette, a pop-out player, or a menu with items you can pin.',
    thumbnailByHand: true,
  },
  {
    id: 'console', title: 'Cast light',
    headline: 'One fader slot casts shadows that soften further away',
    instruction: 'Move the fader slowly and follow one key’s shadow. Then change the color of the light.',
    phoneInstruction: 'Move the fader slowly and follow one key’s shadow. Tap a color.',
    use: 'Light a card from its own progress bar, a volume slider, or a row of switches.',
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
  if (id === 'paint') return {
    id,
    title: 'Munari Paint',
    headline: 'MS Paint where shapes have real materials and shadows',
    instruction: 'Paint pixels on the canvas or draw sculpted shapes wearing lacquer, brushed metal, foil, velvet, and glass.',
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
