// Sample table — every material as an object laid out under one lamp, the way a
// materials library lays them out for a client.
//
// The law: every sample is a solid with real sides, and its shadow falls away
// from the lamp, which is the pointer. A sample under the pointer lifts off the
// table and turns, so its sides and its shadow show how thick it is.
//
// Glass lies on a card printed with its name, because it shows only what the
// canvas drew behind it. The name to read is under the card, clear of the glass.
//
// Ownership: materialsCuts.ts gives each material its solid, and
// materialsTable.css owns the sizes. This module owns the light and the order.

import { useState } from 'react'
import { SurfaceCanvas, createSurfaceLight, type SurfaceFinish, type SurfaceLighting, type SurfaceShadowOptions } from '@petepetrash/munari/gpu'
import { FINISHES, GLASS_FINISHES, nameOf, type MaterialId } from './materialsCatalog'
import { cutOf, isGlass, type GlassId, type SolidId } from './materialsCuts'
import { Glass, Sample, useSampleTilt, type SampleTilt } from './materialsSample'
import './materialsTable.css'

const CANVAS_ID = 'materials-table'

// High enough over the table that a shadow stays about as long as its sample
// is thick. By eye.
//
// A pure white key and rim. The studio's own are warm, which turned the matte
// sheen brown and the titanium khaki.
//
// The panel is a tall window to the left. It stands still while the lamp
// follows the pointer, so a gloss shows both. By eye.
const LIGHTING: SurfaceLighting = {
  key: createSurfaceLight({ follow: 'pointer', z: 560, size: [220, 110], color: '#ffffff' }),
  rim: { color: '#ffffff' },
  panel: { direction: 290, elevation: 64, width: 13, height: 44, softness: 0.12, brightness: 0.9 },
}
const FOV = 34
// The library draws a shadow fainter the closer its sample is to the page, so
// `opacity` is a lifted sample's. A stronger one turned the oil-slick foil's
// shadow into a dark slab. By eye.
const SHADOW: SurfaceShadowOptions = { opacity: 0.2, blur: 16 }
const GLASS_SHADOW: SurfaceShadowOptions = { opacity: 0.05, blur: 18 }

// A sample stands a little off the table, so it casts a shadow at rest.
const REST_RISE = 14
const GLASS_RISE = 30
const TILT = 0.24
const LIFT = 38

// Reading order. materialsTable.css places each by its id.
const GROUPS: readonly { readonly area: string; readonly ids: readonly MaterialId[] }[] = [
  { area: 'table-first', ids: ['lacquer-black', 'matte-sheen', 'ceramic-celadon', 'foil-oil-slick', 'glass-crystal', 'titanium-brushed'] },
  { area: 'table-second', ids: ['paper-office', 'aluminum-blue', 'lacquer-crimson', 'polymer-charcoal', 'wax-silicone', 'velvet-midnight', 'foil-holographic'] },
  {
    area: 'table-third',
    ids: [
      'paper-kraft', 'rubber-black', 'glass-frosted', 'wax-candle', 'foil-crumpled', 'wax-beeswax', 'rubber-grip', 'paper-cold-press',
      'rubber-silicone', 'glass-cobalt', 'glass-clear',
    ],
  },
]

const isDome = (id: GlassId) => id === 'glass-crystal' || id === 'glass-cobalt'

function GlassSample({ id, tilt }: { readonly id: GlassId; readonly tilt: SampleTilt }) {
  const glass = { canvasId: CANVAS_ID, finishAt: GLASS_FINISHES[id], tilt, rise: GLASS_RISE, shadow: GLASS_SHADOW }
  return (
    <div className="table-stack">
      <Sample canvasId={CANVAS_ID} rise={-2} renderOrder={-1} className="table-card">
        <span className="table-card-print" aria-hidden="true">{nameOf(id)}</span>
      </Sample>
      <Glass {...glass} frameClassName="table-glass" className={isDome(id) ? 'table-disc' : 'table-pane'} />
    </div>
  )
}

function SolidSample({ id, tilt, isCanvasReady }: { readonly id: SolidId; readonly tilt: SampleTilt; readonly isCanvasReady: boolean }) {
  const { shape, corner, outline } = cutOf(id)
  // A solid's rounded edge is in its mesh, so the finish's own edge would bevel it twice.
  const finish: SurfaceFinish = { ...FINISHES[id], edge: { width: 0, rimColor: null } }
  return (
    <div className="table-solid" style={{ borderRadius: outline }}>
      <Sample canvasId={CANVAS_ID} isCanvasReady={isCanvasReady} finish={finish} shape={shape} tilt={tilt} rise={REST_RISE} shadow={SHADOW} className="table-sample" style={{ borderRadius: corner }} />
    </div>
  )
}

function TableItem({ id, isCanvasReady }: { readonly id: MaterialId; readonly isCanvasReady: boolean }) {
  const tilt = useSampleTilt(CANVAS_ID, TILT, LIFT)
  return (
    <li className="table-item" data-material={id} {...tilt.bind}>
      {isGlass(id) ? <GlassSample id={id} tilt={tilt} /> : <SolidSample id={id} tilt={tilt} isCanvasReady={isCanvasReady} />}
      <span className="table-name">{nameOf(id)}</span>
    </li>
  )
}

export function MaterialsTable() {
  const [isCanvasReady, setIsCanvasReady] = useState(false)
  return (
    <SurfaceCanvas id={CANVAS_ID} lighting={LIGHTING} fov={FOV} onReady={() => setIsCanvasReady(true)}>
      <div className="table">
        {GROUPS.map(({ area, ids }) => (
          <ul key={area} className={`table-group ${area}`}>{ids.map((id) => <TableItem key={id} id={id} isCanvasReady={isCanvasReady} />)}</ul>
        ))}
      </div>
    </SurfaceCanvas>
  )
}
