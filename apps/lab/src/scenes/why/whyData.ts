// Why Munari data — structured copy, paradigm comparison, capability cards, and walkthrough entries.
//
// The law: every metric on the page matches the measurement in `docs/platform.md`
// or the decision that records it.
//
// Read the examples as text so copyable imports never run in the page.

import type { DemoId } from '../../components/sceneCatalog'
import HANDOFF_SNIPPET from '../../examples/LitCardHandoff.tsx?raw'
import CURVED_INPUT_SNIPPET from '../../examples/CurvedSheet.tsx?raw'
import ANCHOR_TSL_SNIPPET from '../../examples/AnchoredButton.tsx?raw'
import SPATIAL_BOARD_SNIPPET from '../../examples/SpatialBoard.tsx?raw'
import ELEMENT_CAPTURE_SNIPPET from '../../examples/PageWithLens.tsx?raw'
import SNAPDOM_SNIPPET from '../../examples/enableCapture.ts?raw'

export type DiagramKind = 'handoff' | 'curve' | 'anchor' | 'resize' | 'capture' | 'engines'

export interface RelatedSceneLink {
  readonly id: string
  readonly label: string
}

export interface PromotedDemoLink {
  readonly id: DemoId
  readonly label: string
}

export interface LifecycleMode {
  readonly badge: string
  readonly title: string
  readonly detail: string
}

export interface UnlockItem {
  readonly wall: string
  readonly title: string
  readonly detail: string
  readonly demos: readonly PromotedDemoLink[]
}

export interface DecisionCard {
  readonly tag: string
  readonly title: string
  readonly verdict: string
  readonly detail: string
}

export interface WhySectionItem {
  readonly id: string
  readonly number: string
  readonly navLabel: string
  readonly title: string
  readonly summary: string
  readonly breaksTitle: string
  readonly breaksPoints: readonly string[]
  readonly munariTitle: string
  readonly munariPoints: readonly string[]
  readonly diagram: DiagramKind
  readonly demoId: DemoId
  readonly demoTitle: string
  readonly demoThumb: string
  readonly demoInstruction: string
  readonly relatedScenes: readonly RelatedSceneLink[]
  readonly code: string
}

export interface TradeoffItem {
  readonly title: string
  readonly detail: string
}

export interface ComparisonRow {
  readonly requirement: string
  readonly cssAndDrei: string
  readonly diyCanvas: string
  readonly munari: string
}

export const PARADIGM_CARDS: readonly DecisionCard[] = [
  {
    tag: 'Draws on change',
    title: 'Standard HTML & CSS',
    verdict: 'Sharp text and native controls, flat boxes',
    detail:
      'The browser lays out text and handles forms, selection and focus. Start here for a flat transform, shadow or blur.',
  },
  {
    tag: 'Often draws every frame',
    title: 'Full-canvas WebGL',
    verdict: 'Direct control over the scene',
    detail:
      'A scene renderer gives you control over models and graphics. If a control exists only as pixels, you supply its interaction and accessibility.',
  },
  {
    tag: 'Draws on demand',
    title: 'Munari',
    verdict: 'Keep the HTML page, shade what needs it',
    detail:
      'Choose which components enter the scene. Your app supplies the gestures and animation. Munari draws the HTML and maps input back to its controls.',
  },
]

export const LIFECYCLE_MODES: readonly LifecycleMode[] = [
  {
    badge: 'For a gesture or transition',
    title: 'Enter the scene while something moves',
    detail:
      'Set inScene for a drag or fold. Munari waits for a draw before the scene takes over. Clear inScene to request the return to the page.',
  },
  {
    badge: 'For lasting light or glass',
    title: 'Stay in the scene and draw on change',
    detail:
      'Set pointerMode="surfaces" on an overlay. When an animation library changes a value outside React, ask the canvas for a frame.',
  },
]

export const UNLOCK_ITEMS: readonly UnlockItem[] = [
  {
    wall: 'Shared light',
    title: 'One light across separate components',
    detail:
      'Several components can share one light. On /gpu, pageShadow() casts a shadow as a card rises above the page.',
    demos: [
      { id: 'flight', label: 'Flight' },
    ],
  },
  {
    wall: 'Glass and materials',
    title: 'Refraction and physical materials over selectable text',
    detail:
      'Sample the scene behind a control to refract it, or use a material that gives a card paper grain or a brushed metal finish.',
    demos: [
      { id: 'selection', label: 'Selection' },
      { id: 'knobs', label: 'Knobs' },
    ],
  },
  {
    wall: 'Curved geometry',
    title: 'Bent, elastic and dissolving UI made of real controls',
    detail:
      'These demos combine Munari with app code to fold a window into a dock, crumple a card or turn typed words into particles.',
    demos: [
      { id: 'genie', label: 'Genie' },
      { id: 'flight', label: 'Flight' },
      { id: 'plume', label: 'Plume' },
    ],
  },
  {
    wall: 'Shaders that follow layout',
    title: 'Shaders and 3D parts that stay on a responsive layout',
    detail:
      'On the Three.js entry, Surface.Anchor uses a measurement from a drawn capture to place a dial over its label.',
    demos: [
      { id: 'knobs', label: 'Knobs' },
      { id: 'marble-hand', label: 'Chrome hand' },
    ],
  },
  {
    wall: 'Depth',
    title: 'From the page into 3D and back',
    detail:
      'Components sit in normal page flow and lift into a scene where 3D objects pass in front of and behind them. They return to plain HTML with their React state and focus.',
    demos: [
      { id: 'logo', label: 'Logo' },
      { id: 'flight', label: 'Flight' },
    ],
  },
]

export const DECISION_CARDS: readonly DecisionCard[] = [
  {
    tag: 'No capture',
    title: 'CSS perspective() or Drei <Html>',
    verdict: 'Use when planes stay flat',
    detail:
      'Use CSS for a flat tilt. Use Drei to position HTML beside 3D objects. Keep your preferred animation library for timing.',
  },
  {
    tag: 'Chrome 157+',
    title: 'Raw HTML-in-canvas',
    verdict: 'Use for direct browser capture',
    detail:
      'Draw HTML into a canvas where the API is available. With WebGPU, your code keeps hit testing in sync with the image.',
  },
  {
    tag: '@petepetrash/munari',
    title: 'Munari',
    verdict: 'Use for lit, refracted or bent UI on real HTML',
    detail:
      'Choose this when a control needs light, refraction or a bend that changes where a click lands. Use the WebGPU entry for UI or the Three.js entry for a larger scene.',
  },
]

export const WHY_SECTIONS: readonly WhySectionItem[] = [
  {
    id: 'handoff',
    number: '01',
    navLabel: 'Page to scene',
    title: 'How the page hands a component to the scene',
    summary:
      'The page keeps showing the component until the scene has drawn it. Requesting a change alone cannot tell you which version is visible.',
    breaksTitle: 'If you build it yourself',
    breaksPoints: [
      'drawElementImage needs a child of the canvas. A capture limited to the border box cuts off outer shadows.',
      'Hiding the HTML when React state changes leaves a gap while the shader compiles and the texture uploads.',
      'Moving a focused node with appendChild can lose focus, selection and scroll position.',
    ],
    munariTitle: 'What Munari does',
    munariPoints: [
      'Compiles the shader and waits for the first frame drawn on screen, then hides the page copy in that same frame.',
      'Keeps the live component mounted and uses Element.moveBefore where available.',
      'Where moveBefore is missing, restores focus, selection and scroll after the move. A running CSS animation can restart.',
    ],
    diagram: 'handoff',
    demoId: 'logo',
    demoTitle: 'Logo',
    demoThumb: '/thumbs/logo.jpg',
    demoInstruction: 'Switch the letters between HTML and 3D, then change their shape and motion.',
    relatedScenes: [
      { id: 'flight', label: 'Flight' },
      { id: 'genie', label: 'Genie' },
      { id: 'glass', label: 'Glass compositor' },
    ],
    code: HANDOFF_SNIPPET,
  },
  {
    id: 'input',
    number: '02',
    navLabel: 'Input on curves',
    title: 'Input that works on curved meshes',
    summary:
      'A single transform can represent a tilted plane. On a curved mesh, each visible point needs to map back to the right control.',
    breaksTitle: 'If you build it yourself',
    breaksPoints: [
      'A vertex shader alone bends the picture but leaves hit testing on the original geometry.',
      'A canvas covering the page can intercept clicks and scrolling meant for the HTML underneath.',
    ],
    munariTitle: 'What Munari does',
    munariPoints: [
      'pointerMode="surfaces" lets the pointer through the canvas everywhere except over a Surface.',
      'With pointerRoute="auto", eligible flat Surfaces can use native input. On bent meshes or with snapDOM, Munari relays pointer events.',
      'deformSurfaceGeometry moves the vertices that the hit test reads. Bent content gets [data-hover] and [data-active], and the wheel still scrolls it.',
    ],
    diagram: 'curve',
    demoId: 'genie',
    demoTitle: 'Genie',
    demoThumb: '/thumbs/genie.jpg',
    demoInstruction: 'Drag or minimize the window so it bends into the dock, or reverse it on the way.',
    relatedScenes: [
      { id: 'fisheye', label: 'Fisheye list' },
      { id: 'slider', label: 'Magnified slider' },
      { id: 'optics', label: 'Optics' },
    ],
    code: CURVED_INPUT_SNIPPET,
  },
  {
    id: 'anchors',
    number: '03',
    navLabel: '3D anchors & color',
    title: '3D parts that follow the layout, shaders that keep the colors',
    summary:
      'Attach bezels, dials and shadows to elements in a responsive layout, and shade the captured HTML without dark edges.',
    breaksTitle: 'If you build it yourself',
    breaksPoints: [
      'getBoundingClientRect() reports the new layout before the new capture arrives, so a 3D bezel jumps ahead during a resize.',
      'A stock Three.js material reads the capture’s premultiplied sRGB color as ordinary color, which gives translucent pixels the wrong brightness. Tone mapping shifts UI colors.',
    ],
    munariTitle: 'What Munari does',
    munariPoints: [
      'Mark a box with data-munari-anchor. Surface.Anchor uses its last usable measurement. On a tilted Surface with native input, that position can stay fixed during resize.',
      'SurfaceCanvas turns the renderer’s tone mapping off, so CSS colors stay the same.',
      'useSurfaceNodes() and premultipliedOutput() let a custom shader keep translucent edges clean.',
    ],
    diagram: 'anchor',
    demoId: 'knobs',
    demoTitle: 'Knobs',
    demoThumb: '/thumbs/knobs.jpg',
    demoInstruction: 'Drag a dial up or down, flip the power, and drag the lower-right corner to resize the panel.',
    relatedScenes: [
      { id: 'material-finishes', label: 'Material finishes' },
    ],
    code: ANCHOR_TSL_SNIPPET,
  },
  {
    id: 'sharpness',
    number: '04',
    navLabel: 'Sharp text, idle canvas',
    title: 'Capture resolution and drawing on demand',
    summary:
      'Panels share the scene’s depth with its meshes, gain resolution as the camera approaches, and stop drawing when nothing moves.',
    breaksTitle: 'If you build it yourself',
    breaksPoints: [
      'Setting canvas.width clears the canvas, and Chrome repaints it after the frame that asked. In one test that resized on every frame, 38 of 40 frames were blank.',
      'Reusing a low-resolution capture when a panel approaches the camera can blur the text.',
      'Drawing on every animation frame keeps the GPU busy even with an unchanged scene.',
    ],
    munariTitle: 'What Munari does',
    munariPoints: [
      'Keeps the last image available during a resize. Texture limits and the chosen quality setting bound capture resolution.',
      'Lines up a flat, still Surface with the device pixels, so a 1 px border matches the page.',
      'With frameloop="demand", stops drawing once motion and captures finish.',
    ],
    diagram: 'resize',
    demoId: 'tear-planner',
    demoTitle: 'Tear-off planner',
    demoThumb: '/thumbs/tear-planner.jpg',
    demoInstruction: 'Lift the bottom corner of today’s page and let it fall back, then read its small type.',
    relatedScenes: [
      { id: 'workspace', label: '3D Workspace' },
      { id: 'candidates', label: 'Candidate studies' },
    ],
    code: SPATIAL_BOARD_SNIPPET,
  },
  {
    id: 'capture',
    number: '05',
    navLabel: 'Lenses over the page',
    title: 'Page capture for lenses and reflections',
    summary:
      'An article stays in the page, where you can scroll and select it, while a lens, blur or reflection reads a texture of it.',
    breaksTitle: 'If you build it yourself',
    breaksPoints: [
      'A DOM clone alone can miss current form values and scroll positions.',
      'Putting each new frame into React state can trigger a render for every paint.',
    ],
    munariTitle: 'What Munari does',
    munariPoints: [
      'useElementCapture() copies the styles, pseudo-elements, form values and scroll positions of an element that stays in place.',
      'useCaptureFrame(capture).get() returns the latest texture inside useFrame, with no React render.',
    ],
    diagram: 'capture',
    demoId: 'selection',
    demoTitle: 'Selection',
    demoThumb: '/thumbs/selection.jpg',
    demoInstruction: 'Drag across words on the page to select them, and watch the glass refract the text.',
    relatedScenes: [
      { id: 'marble-hand', label: 'Chrome hand' },
      { id: 'veil', label: 'Progressive blur veil' },
    ],
    code: ELEMENT_CAPTURE_SNIPPET,
  },
  {
    id: 'browsers',
    number: '06',
    navLabel: 'Other browsers',
    title: 'One component in Chrome, Safari, Firefox and iOS',
    summary:
      'Chrome 157 and later include HTML-in-canvas. For other browsers, enable snapDOM and check that the chosen renderer can run.',
    breaksTitle: 'If you build it yourself',
    breaksPoints: [
      'HTML-in-canvas availability varies by browser. Capture and renderer support are separate checks.',
      'An SVG copy can round fractional borders. Capturing it again on each edit costs time.',
    ],
    munariTitle: 'What Munari does',
    munariPoints: [
      'enableSnapdomCapture() keeps HTML-in-canvas where the browser has it, uses snapDOM elsewhere, and reuses the fonts between captures in Safari.',
      'If HTML capture is unavailable, a page-backed component can stay on the page. Check onStatusChange on /gpu or useSurfaceStatus() on the Three.js entry.',
    ],
    diagram: 'engines',
    demoId: 'flight',
    demoTitle: 'Flight',
    demoThumb: '/thumbs/flight.jpg',
    demoInstruction: 'Drag a card between columns, then switch between Auto engine and Force snapDOM to compare.',
    relatedScenes: [
      { id: 'plume', label: 'Plume' },
      { id: 'distortion-wave', label: 'Distortion wave' },
    ],
    code: SNAPDOM_SNIPPET,
  },
]

export const TRADEOFFS: readonly TradeoffItem[] = [
  {
    title: 'Bundle size',
    detail:
      'The /gpu entry draws directly with WebGPU. The root entry needs Three.js and React Three Fiber. Load that route on demand and measure your own production build.',
  },
  {
    title: 'TSL materials on the Three.js entry',
    detail:
      'SurfaceCanvas does not accept GLSL, which rules out ShaderMaterial, onBeforeCompile and GLSL-based Drei helpers such as Text. Write custom shaders with three/tsl.',
  },
  {
    title: 'Rules for captured content',
    detail:
      'Pair :hover and :active with [data-hover] and [data-active]. Avoid mask-image in the captured subtree. Some content, including embedded documents and shadow roots, stays on the page. Only /gpu can move eligible video into the scene.',
  },
  {
    title: 'snapDOM is slower',
    detail:
      'snapDOM rasterizes a copy. It can lag behind rapid edits and cannot follow every frame of an animation. Keep content that must play continuously on the page.',
  },
]

export const COMPARISON_ROWS: readonly ComparisonRow[] = [
  {
    requirement: 'Flat, tilted cards',
    cssAndDrei: 'Native CSS transforms',
    diyCanvas: 'More work than it needs',
    munari: 'Use CSS unless you need light or shaders',
  },
  {
    requirement: 'Shared light, refraction or bent meshes on live UI',
    cssAndDrei: 'No, content stays flat',
    diyCanvas: 'Your own shaders and hit testing',
    munari: 'finish, useSurfaceNodes and deformSurfaceGeometry',
  },
  {
    requirement: 'Enter 3D from normal page flow',
    cssAndDrei: 'CSS 3D can, <Html> is scene only',
    diyCanvas: 'Keep HTML visible until the first draw',
    munari: 'Coordinates the draw, focus and scroll',
  },
  {
    requirement: 'Clicks and scroll on curved geometry',
    cssAndDrei: 'Flat planes only',
    diyCanvas: 'Supply a mapping for bent geometry',
    munari: 'Use the deformed mesh for hit testing',
  },
  {
    requirement: '3D parts that follow responsive elements',
    cssAndDrei: 'Measure with ResizeObserver',
    diyCanvas: 'Match measurements to the captured frame',
    munari: 'Surface.Anchor and useSurfaceAnchorBox()',
  },
  {
    requirement: 'Resizing, zoom and idle cost',
    cssAndDrei: 'Handled by the browser',
    diyCanvas: 'Manage resize and frame scheduling',
    munari: 'Retains the image and draws on demand',
  },
  {
    requirement: 'Safari, Firefox and iOS',
    cssAndDrei: 'Built in',
    diyCanvas: 'Not available',
    munari: 'Opt-in snapDOM or page HTML',
  },
]
