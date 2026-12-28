// Why Munari data — structured copy, paradigm comparison, capability cards, and walkthrough entries.
//
// The law: every metric on the page matches the measurement in `docs/platform.md`
// or the decision that records it.
//
// Ownership: this module holds static copy and types; `whySnippets.ts` holds
// copyable JSX blocks; `Why.tsx`, `whyDiagrams.tsx`, and `whyStage.tsx` render them.

import type { DemoId } from '../../components/sceneCatalog'
import {
  ANCHOR_TSL_SNIPPET,
  CURVED_INPUT_SNIPPET,
  ELEMENT_CAPTURE_SNIPPET,
  HANDOFF_SNIPPET,
  SNAPDOM_SNIPPET,
  SPATIAL_BOARD_SNIPPET,
} from './whySnippets'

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
      'Text, selection, forms, autofill, find in page and screen readers all work. Each element is a flat plane with its own shadow and blur, and no shared light or shader.',
  },
  {
    tag: 'Often draws every frame',
    title: 'Full-canvas WebGL',
    verdict: 'Shared light and shaders, no browser controls',
    detail:
      'One light, refraction and curved geometry across the whole scene. You rebuild text layout, inputs, selection, autofill and screen reader support yourself.',
  },
  {
    tag: 'No frames at rest',
    title: 'Munari',
    verdict: 'Keep the HTML page, shade what needs it',
    detail:
      'Your page stays ordinary HTML. The React components you choose enter a 3D scene, for one gesture or for as long as you like, and their inputs and text selection keep working.',
  },
]

export const LIFECYCLE_MODES: readonly LifecycleMode[] = [
  {
    badge: 'For a gesture or transition',
    title: 'Enter the scene while something moves',
    detail:
      'Set inScene only while dragging, minimizing or folding. At rest the component is plain HTML. Munari shows the scene once it has drawn the component, and goes back to the page when you clear inScene.',
  },
  {
    badge: 'For lasting light or glass',
    title: 'Stay in the scene and draw on change',
    detail:
      'Set pointerMode="surfaces" so the HTML around the component stays clickable. With frameloop="demand", the canvas draws when light, state or a spring changes, then stops.',
  },
]

export const UNLOCK_ITEMS: readonly UnlockItem[] = [
  {
    wall: 'Shared light',
    title: 'One light and real shadows across separate components',
    detail:
      'A CSS box-shadow is set per element. In a scene, headings, forms and raised cards share one light and cast their shadows from it.',
    demos: [
      { id: 'postcard', label: 'Postcard' },
    ],
  },
  {
    wall: 'Glass and materials',
    title: 'Refraction and physical materials over selectable text',
    detail:
      'CSS stops at flat fills and an even backdrop blur. Custom shaders give live HTML refraction, dispersion, paper grain or machined metal.',
    demos: [
      { id: 'selection', label: 'Selection' },
      { id: 'postcard', label: 'Postcard' },
      { id: 'knobs', label: 'Knobs' },
    ],
  },
  {
    wall: 'Curved geometry',
    title: 'Bent, elastic and dissolving UI made of real controls',
    detail:
      'CSS transforms keep an element flat. Munari bends a window into a dock, crumples a dragged card and turns typed words into particles.',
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
      'A shader can read the color and alpha of the captured HTML. Surface.Anchor gives the box of a named element from the same capture, so dials and resize handles stay on the elements they belong to.',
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
      'Sharp text in every browser, with nothing to capture. Choose this when the UI stays flat and needs no shaders, refraction or meshes cutting through it.',
  },
  {
    tag: 'Chrome 157+',
    title: 'Raw HTML-in-canvas',
    verdict: 'Use for a flat demo in one browser',
    detail:
      'Put one element inside <canvas content="drawable"> and draw it on a flat quad. Chrome handles focus, typing and clicks on a tilted plane. Shadows are cut off at the border box.',
  },
  {
    tag: '@petepetrash/munari',
    title: 'Munari',
    verdict: 'Use for lit, refracted or bent UI on real HTML',
    detail:
      'Components start in the page and gain shared light, refraction or curved motion with no blank frame. Input stays accurate on bent meshes. snapDOM covers Safari and Firefox.',
  },
]

export const WHY_SECTIONS: readonly WhySectionItem[] = [
  {
    id: 'handoff',
    number: '01',
    navLabel: 'No blank frame',
    title: 'Plain HTML at rest, no flash on the way into 3D',
    summary:
      'The component stays in the page, with its CSS shadow, until the scene has drawn it. The scene takes over on that same frame.',
    breaksTitle: 'If you build it yourself',
    breaksPoints: [
      'drawElementImage accepts only direct children of <canvas>. The component has to live in a canvas even at rest, and its box-shadow is cut off.',
      'Hiding the HTML when React state changes leaves a gap while the shader compiles and the texture uploads.',
      'Moving a node with appendChild drops focus and text selection, and resets scrollTop to 0.',
    ],
    munariTitle: 'What Munari does',
    munariPoints: [
      'Compiles the shader and waits for the first frame drawn on screen, then hides the page copy in that same frame.',
      'Moves the mounted React subtree with Element.moveBefore and puts the text selection back, so focus, selection and scroll survive.',
      'Where moveBefore is missing, as in Safari, uses insertBefore and restores focus, selection and scroll. A running CSS animation is lost.',
    ],
    diagram: 'handoff',
    demoId: 'postcard',
    demoTitle: 'Postcard',
    demoThumb: '/thumbs/postcard.jpg',
    demoInstruction: 'Type in the form, select text, then lift the postcard into 3D and return it.',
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
      'Chrome finds the right element on a flat, tilted canvas. Once the mesh bends, it looks in the wrong place. Munari uses the browser on flat Surfaces and sends the input itself on bent ones.',
    breaksTitle: 'If you build it yourself',
    breaksPoints: [
      'A vertex shader bends the picture but leaves the hit area flat. At the rim of the Fisheye list, clicks landed 60 px off, nearly three 22 px rows.',
      'A full-page <canvas> takes the clicks and wheel scroll meant for the HTML under it.',
    ],
    munariTitle: 'What Munari does',
    munariPoints: [
      'pointerMode="surfaces" lets the pointer through the canvas everywhere except over a Surface.',
      'pointerRoute="auto", the default, uses the browser’s own hit testing while a Surface is flat, and sends the events itself while it is bent.',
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
      'data-munari-anchor and <Surface.Anchor> place 3D children from the capture that the mesh is showing.',
      'SurfaceCanvas turns the renderer’s tone mapping off, so CSS colors stay the same.',
      'useSurfaceNodes() and premultipliedOutput() let a custom shader keep translucent edges clean.',
    ],
    diagram: 'anchor',
    demoId: 'knobs',
    demoTitle: 'Knobs',
    demoThumb: '/thumbs/knobs.jpg',
    demoInstruction: 'Drag a dial up or down, flip the power, and drag the lower-right corner to resize the panel.',
    relatedScenes: [
      { id: 'controls', label: 'Controls bench' },
      { id: 'crystal', label: 'Crystal TSL' },
    ],
    code: ANCHOR_TSL_SNIPPET,
  },
  {
    id: 'sharpness',
    number: '04',
    navLabel: 'Sharp text, idle canvas',
    title: 'Sharp text as the camera moves, no frames at rest',
    summary:
      'Panels share the scene’s depth with its meshes, gain resolution as the camera approaches, and stop drawing when nothing moves.',
    breaksTitle: 'If you build it yourself',
    breaksPoints: [
      'Setting canvas.width clears the canvas, and Chrome repaints it after the frame that asked. In one test that resized on every frame, 38 of 40 frames were blank.',
      'One capture canvas for every panel fixes them all at one resolution, so text blurs up close.',
      'A requestAnimationFrame loop keeps using the GPU when nothing is moving.',
    ],
    munariTitle: 'What Munari does',
    munariPoints: [
      'Keeps the last pixels through a resize, then captures again at the exact size once it settles.',
      'Lines up a flat, still Surface with the device pixels, so a 1 px border matches the page.',
      'With frameloop="demand", stops drawing once motion and captures finish.',
    ],
    diagram: 'resize',
    demoId: 'logo',
    demoTitle: 'Logo',
    demoThumb: '/thumbs/logo.jpg',
    demoInstruction: 'Switch letters between HTML and 3D, then change their shape and motion.',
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
      'Cloning the DOM by hand loses typed values and scroll positions.',
      'Passing each captured frame through React state renders the component again on every paint.',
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
      'Chrome 157 and later draw the live element. Other browsers use snapDOM when you turn it on, or show the same HTML on the page.',
    breaksTitle: 'If you build it yourself',
    breaksPoints: [
      'Safari, Firefox and every iOS browser lack HTML-in-canvas.',
      'Drawing HTML through an SVG image rounds fractional borders to whole pixels, and Safari spends extra frames on fonts for each capture.',
    ],
    munariTitle: 'What Munari does',
    munariPoints: [
      'enableSnapdomCapture() keeps HTML-in-canvas where the browser has it, uses snapDOM elsewhere, and reuses the fonts between captures in Safari.',
      'Without snapDOM, the content stays on the page and keeps working. useSurfaceStatus() says why.',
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
      'With React, the Three.js entry is about 576 kB gzipped, mostly Three.js. Load its route with React.lazy(). The /gpu entry is about 88 kB, and 48 kB more once WebGPU starts.',
  },
  {
    title: 'TSL materials on the Three.js entry',
    detail:
      'SurfaceCanvas does not accept GLSL, which rules out ShaderMaterial, onBeforeCompile and GLSL-based Drei helpers such as Text. Write custom shaders with three/tsl.',
  },
  {
    title: 'Rules for captured content',
    detail:
      'Write [data-hover] and [data-active] beside :hover and :active. Leave out mask-image, which turns the capture black. Content that holds an <iframe>, audio, or custom or shadow DOM stays on the page. Only the /gpu entry can move a <video>.',
  },
  {
    title: 'snapDOM is slower',
    detail:
      'On the Knobs panel at pixel ratio 2, typing reached the texture in 12 ms with HTML-in-canvas and 37 ms with snapDOM, or up to 150 ms more during another capture. snapDOM holds a live Surface still in the scene, updates a live element capture about 4 times a second, and updates a dragged text selection at most 9 times a second.',
  },
]

export const COMPARISON_ROWS: readonly ComparisonRow[] = [
  {
    requirement: 'Flat, tilted cards',
    cssAndDrei: 'Built in, in every browser',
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
    diyCanvas: 'Blank while the shader compiles',
    munari: 'No blank frame, focus and scroll kept',
  },
  {
    requirement: 'Clicks and scroll on curved geometry',
    cssAndDrei: 'Flat planes only',
    diyCanvas: 'The hit area stays flat, so clicks miss',
    munari: 'Works flat or bent',
  },
  {
    requirement: '3D parts that follow responsive elements',
    cssAndDrei: 'Measure with ResizeObserver',
    diyCanvas: 'Layout changes before the texture does',
    munari: 'Surface.Anchor and useSurfaceAnchorBox()',
  },
  {
    requirement: 'Resizing, zoom and idle cost',
    cssAndDrei: 'Handled by the browser',
    diyCanvas: 'Resizing clears the canvas, and a loop never idles',
    munari: 'Keeps the last pixels and stops when still',
  },
  {
    requirement: 'Safari, Firefox and iOS',
    cssAndDrei: 'Built in',
    diyCanvas: 'Not available',
    munari: 'snapDOM, or the HTML on the page',
  },
]
