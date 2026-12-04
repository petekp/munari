import { useState } from 'react'
import {
  Surface,
  SurfaceCanvas,
  createDynamicManifestDriver,
  unlitSurfaceManifest,
  type SurfaceFrameContext,
  type SurfacePresentation,
} from '@petepetrash/munari/gpu'

const colors = ['#db394ccc', '#43c15ccc', '#395ee4cc'] as const
const writer = { ...unlitSurfaceManifest, depthWrite: true }
const overlay = { ...unlitSurfaceManifest, depthTest: false }
const overwriter = { ...unlitSurfaceManifest, depthTest: false, depthWrite: true }

const unlit = {}
const depthWriter = { material: writer }
const layers = {
  unlit: [unlit, unlit],
  reverse: [unlit, unlit],
  'first-writes': [depthWriter, unlit],
  'last-writes': [unlit, depthWriter],
  'both-write': [depthWriter, depthWriter],
  overlay: [depthWriter, { material: overlay }, unlit],
  overwrite: [depthWriter, { material: overwriter }, unlit],
  'pass-through': [unlit, unlit],
  dynamic: [{ materialFactory: createDynamicManifestDriver(writer, []).factory }, unlit],
  poster: [
    {
      materialFactory: createDynamicManifestDriver(
        unlitSurfaceManifest,
        [{ kind: 'external-texture', textureBinding: 1, getSource: () => null }],
        { fallback: writer },
      ).factory,
    },
    unlit,
  ],
}

const retained = new Map<number, HTMLInputElement>()

function readPaintedFields() {
  return Array.from(retained, ([index, input]) => ({
    index,
    focused: input === document.activeElement,
    value: input.value,
  }))
}

function Field({ index, scenario, native }: { index: number; scenario: keyof typeof layers; native: boolean }) {
  const [presentation, setPresentation] = useState<SurfacePresentation>('page')
  const triple = layers[scenario].length === 3
  const tilt = triple ? [-0.45, 0.45, 0] : [0, 0.4]
  const rank = scenario === 'reverse' ? 1 - index : index
  function pose(frame: SurfaceFrameContext) {
    frame.setPose({ ...frame.basePose, ry: tilt[index], z: rank * 0.25 })
  }
  return (
    <div
      data-field-slot={index}
      data-presentation={presentation}
      style={{ position: 'absolute', width: 260, left: 170, top: 100, pointerEvents: 'none' }}
    >
      <Surface
        inScene
        pointerRoute={native ? 'auto' : 'relay'}
        {...layers[scenario][index]}
        onFrame={pose}
        onPresentationChange={setPresentation}
        pointerEvents={scenario === 'pass-through' && index === 1 ? 'none' : 'geometry'}
      >
        <input
          ref={(input) => {
            if (input && !retained.has(index)) retained.set(index, input)
          }}
          aria-label={'Field ' + index}
          data-painted-field={index}
          type="text"
          defaultValue={'Field ' + index}
          style={{
            boxSizing: 'border-box',
            width: 260,
            height: 80,
            pointerEvents: 'auto',
            background: colors[index],
            color: '#101010',
            font: '18px monospace',
            border: 0,
            padding: 8,
          }}
        />
      </Surface>
    </div>
  )
}
function isScenario(value: string | null): value is keyof typeof layers {
  return value !== null && Object.hasOwn(layers, value)
}
export function PaintedFields({ params }: { params: URLSearchParams }) {
  Object.assign(window, { readPaintedFields })
  const [writeDepth, setWriteDepth] = useState(false)
  const scenario = writeDepth ? 'first-writes' : params.get('painted')
  if (!isScenario(scenario)) throw Error('Unknown depth scenario: ' + scenario)
  const native = params.get('route') === 'auto'
  const count = layers[scenario].length
  const [adapter, setAdapter] = useState('preparing')
  return (
    <main data-painted-adapter={adapter}>
      <SurfaceCanvas
        style={{ width: 600, height: 300 }}
        pointerMode="surfaces"
        lighting="none"
        softwareRendering="allow"
        onReady={(r) => setAdapter(r.isFallbackAdapter ? 'software' : 'hardware')}
      >
        {Array.from({ length: count }, (_, index) => (
          <Field key={index} index={index} scenario={scenario} native={native} />
        ))}
      </SurfaceCanvas>
      {params.has('swap') && (
        <button data-change-depth type="button" onClick={() => setWriteDepth((v) => !v)}>
          Toggle depth writes
        </button>
      )}
    </main>
  )
}
