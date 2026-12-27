// Reflected panel — a bright rectangle, such as a window, that glossy
// finishes on a canvas reflect.
//
// The law: the panel is a direction and a size in degrees, so it stands far
// away and every card reflects the same one. Both renderers resolve it here
// into axes, tangents and radiance, so equal options draw equal panels. The
// axes are the page's: right, up, and out of the page toward the viewer.
//
// It takes the place of the studio's own fill panel behind the viewer. It gives
// no diffuse light, so a matte card loses the fill and gets a little darker,
// and a satin one shows a broad glow. `environmentIntensity` dims the rest of
// the room without dimming the panel (docs/decisions/renderer.md #79).
//
// Ownership: this module owns the panel's defaults, place and shape.
// finishPanel.ts draws it on three.js, and packages/cli/src/finishAuthor.ts on
// /gpu.

import { hexToLinearRgb } from '../../lib/linearColor'
import { KEY_REST_Y, type ReflectedPanel } from './surfaceLight'

type PageVector = readonly [right: number, up: number, out: number]

// By eye, unmeasured: a tall window to the right, across from the rim.
const PANEL_DIRECTION = 90
const PANEL_ELEVATION = 75
const PANEL_WIDTH = 6
const PANEL_HEIGHT = 50
const PANEL_SOFTNESS = 0.5
const PANEL_COLOR = '#ffffff'
// The linear radiance brightness 1 names. A clear coat facing the viewer
// reflects 4% of it, 0.96, which the finish tone map shows as about 241 of 255.
const PANEL_RADIANCE = 24
// The tangent of half the size grows without limit toward 180 degrees.
const WIDEST = 170

export interface ResolvedPanel {
  /** Unit vectors along the panel's width, along its height, and toward it. */
  readonly right: PageVector
  readonly up: PageVector
  readonly toward: PageVector
  /** Tangents of half the panel's width and height. */
  readonly halfWidth: number
  readonly halfHeight: number
  /** How far the edge fades to each side of the panel's outline, as a tangent. */
  readonly fade: number
  /** Linear rgb. */
  readonly radiance: PageVector
}

const radians = (degrees: number) => (degrees * Math.PI) / 180
const halfTangent = (degrees: number) => Math.tan(radians(Math.min(Math.max(degrees, 0), WIDEST)) / 2)

function towardOf({ direction = PANEL_DIRECTION, elevation = PANEL_ELEVATION }: ReflectedPanel): PageVector {
  // A panel below the page is behind the card, where nothing reflects it.
  const above = radians(Math.min(Math.max(elevation, 0), 90))
  const across = Math.cos(above)
  return [Math.sin(radians(direction)) * across, Math.cos(radians(direction)) * across, Math.sin(above)]
}

/** Toward a panel whose reflection in a flat card stands `x` right of and `y` above the camera's line of sight, seen from `distance`, all in one unit. */
function towardReflectionAt(x: number, y: number, distance: number): PageVector {
  const length = Math.hypot(x, y, distance)
  return [x / length, y / length, distance / length]
}

/** Where a canvas stands in the window, in CSS px. */
export interface PanelCanvas {
  readonly left: number
  readonly top: number
  readonly width: number
  readonly height: number
}

/** Where a canvas's perspective camera stands: from the canvas's center, y up, and in front of the page, in CSS px. */
export interface PanelCamera {
  readonly x: number
  readonly y: number
  readonly distance: number
}

/** Toward `panel` from `camera` over `canvas`; null when its view is not a perspective one. */
function towardIn(panel: ReflectedPanel, canvas: PanelCanvas, camera: PanelCamera | null): PageVector {
  const light = panel.at?.get()
  // An orthographic view looks at every point along one line, so no place on
  // the page names a direction.
  if (!light || camera === null) return towardOf(panel)
  const x = (light.x ?? canvas.left + canvas.width / 2) - canvas.left - canvas.width / 2
  const y = canvas.height / 2 - ((light.y ?? canvas.top + canvas.height * KEY_REST_Y) - canvas.top)
  return towardReflectionAt(x - camera.x, y - camera.y, camera.distance)
}

/** The panel as the shaders of `canvas` read it. */
export function resolvePanel(panel: ReflectedPanel, canvas: PanelCanvas, camera: PanelCamera | null): ResolvedPanel {
  const { width = PANEL_WIDTH, height = PANEL_HEIGHT, softness = PANEL_SOFTNESS, brightness = 1, color = PANEL_COLOR } = panel
  const toward = towardIn(panel, canvas, camera)
  const [x, y, out] = toward
  // The smallest turn from "toward the viewer" to the panel, which keeps a
  // panel at the side upright and has no pole above the page.
  const turn = 1 / (1 + out)
  const halfWidth = halfTangent(width)
  const halfHeight = halfTangent(height)
  const light = PANEL_RADIANCE * Math.max(brightness, 0)
  const [red, green, blue] = hexToLinearRgb(color)
  return {
    right: [1 - x * x * turn, -x * y * turn, -x],
    up: [-x * y * turn, 1 - y * y * turn, -y],
    toward,
    halfWidth,
    halfHeight,
    fade: Math.min(Math.max(softness, 0), 1) * Math.min(halfWidth, halfHeight),
    radiance: [red * light, green * light, blue * light],
  }
}
