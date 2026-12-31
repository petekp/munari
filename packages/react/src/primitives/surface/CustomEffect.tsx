// Custom effect — draws a developer's effect beside a Surface.Mesh.
//
// The law: the effect draws on a plane of its own, as large as the card's box
// and its `reach`, so the capture and the card's own draw stay as they are. A
// mesh with its own geometry, or a material that moves its vertices, leaves the
// plane nothing to follow, so it gets no effect.
//
// The definition's own functions run while React renders and commits, so a
// throw would take down the canvas the card stands in (found 2026-12-30). A TSL
// `Fn` runs later, when three builds the shader: three catches its error, logs
// it and draws the plane with a plain material, over the card. Either way the
// effect is reported and dropped, and the card draws on.
//
// Ownership: defineSurfaceEffect.ts loads this module with the effect's nodes;
// BesideMesh.tsx places the draw; edgeLightLaw.ts owns the fade.

import { Component, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import * as THREE from 'three'
import { useThree } from '@react-three/fiber'
import { Node, type NodeBuilder } from 'three/webgpu'
import { Fn, float, positionLocal, uniform, uv, vec2, vec3, vec4 } from 'three/tsl'

import { effectError, reachOf, warnCannotFollow } from '../../lib/customEffect'
import { hexToLinearRgb } from '../../lib/linearColor'
import { encodedOutput, encodeSurfaceColor } from '../../lib/surfaceOutput'
import { useLatest } from '../useLatest'
import { BesideMesh, besideMaterial, type BesideDraw } from './BesideMesh'
import { cardOutline } from './cardOutline'
import type { SurfaceEffectDefinition, SurfaceEffectNodes, SurfaceEffectShade } from './defineSurfaceEffect'
import { createEdgeFade } from './edgeLightLaw'
import { keyOf, placeKeyLight } from './keyLightPlacement'
import type { EffectCode, EffectSources } from './surfaceEffect'
import { attachSurfaceLight, isSurfaceLight, KEY_COLOR } from './surfaceLight'

type BuildShade<TOptions> = (card: SurfaceEffectNodes) => SurfaceEffectShade<TOptions>

interface CustomDraw<TOptions> extends BesideDraw {
  readonly shade: SurfaceEffectShade<TOptions>
  readonly key: ReturnType<typeof keyUniforms>
  readonly strength: { value: number }
  /** CSS px past the card's box. */
  readonly reach: { value: number }
}

function keyUniforms() {
  return { position: uniform(new THREE.Vector3()), color: uniform(new THREE.Color(1, 1, 1)), brightness: uniform(0) }
}

/** The effect's color. It hands on what a TSL `Fn` in it throws, which three keeps to itself. */
class ReportedColor extends Node<'vec4'> {
  constructor(readonly color: Node<'vec4'>, private readonly onError: (error: Error) => void) {
    super('vec4')
  }

  override setup() {
    return this.color
  }

  override build(builder: NodeBuilder, output?: string | Node | null) {
    try {
      return super.build(builder, output)
    } catch (error) {
      this.onError(error instanceof Error ? error : new Error(String(error)))
      throw error
    }
  }
}

function createDraw<TOptions>(
  { stage, blend = 'over' }: SurfaceEffectDefinition<TOptions>, build: BuildShade<TOptions>, { size, radii }: EffectSources['slot'], reversedDepth: boolean, onError: (error: Error) => void,
): CustomDraw<TOptions> {
  const shown = uniform(0)
  const strength = uniform(0)
  const reach = uniform(0)
  const key = keyUniforms()
  const material = besideMaterial(stage === 'behind' ? -1 : 1, reversedDepth, blend)
  const grown = size.add(reach.mul(2))
  material.positionNode = vec3(positionLocal.xy.mul(grown.div(size)), positionLocal.z)
  const plane = uv().sub(0.5).mul(grown)
  const at = vec2(plane.x, plane.y.negate())
  const { distance, outward } = cardOutline(at, size.mul(0.5), radii, float(0))
  const shade = build({ at, distance, outward, size, key })
  const shaded = new ReportedColor(shade.color, onError)
  material.outputNode = Fn(() => {
    const color = vec4(shaded).toVar()
    const alpha = color.a.saturate().mul(strength).mul(shown).toVar()
    return encodedOutput(vec4(encodeSurfaceColor(color).rgb.mul(alpha), alpha))
  })()
  return { material, shown, stage, onCard: false, shade, key, strength, reach }
}

export function effectCode<TOptions>(definition: SurfaceEffectDefinition<TOptions>, build: BuildShade<TOptions>): EffectCode<TOptions> {
  return {
    renderEffect(sources, options) {
      if (!sources.flat) {
        warnCannotFollow(definition.name, 'whose mesh has a geometry of its own')
        return null
      }
      return (
        <EffectBoundary name={definition.name}>
          <CustomEffect {...sources} definition={definition} build={build} options={options} />
        </EffectBoundary>
      )
    },
  }
}

interface EffectBoundaryProps {
  readonly name: string
  readonly children: ReactNode
}

class EffectBoundary extends Component<EffectBoundaryProps, { readonly hasFailed: boolean }> {
  state = { hasFailed: false }

  static getDerivedStateFromError() {
    return { hasFailed: true }
  }

  componentDidCatch(error: Error) {
    globalThis.reportError(effectError(this.props.name, error))
  }

  render() {
    return this.state.hasFailed ? null : this.props.children
  }
}

interface CustomEffectProps<TOptions> extends EffectSources {
  readonly definition: SurfaceEffectDefinition<TOptions>
  readonly build: BuildShade<TOptions>
  readonly options: TOptions
}

function CustomEffect<TOptions>({ definition, build, options, canvasKey, slot: { size, radii }, frames, holdLanding, invalidate, place, custom, drawsColor, holdDraw, frontMesh, useCompiled }: CustomEffectProps<TOptions>) {
  const reversedDepth = useThree(({ gl }) => 'reversedDepthBuffer' in gl && gl.reversedDepthBuffer === true)
  const [shaderError, setShaderError] = useState<Error | null>(null)
  // Thrown here, it reaches the boundary, before the mesh that waits for this shader shows.
  if (shaderError) throw shaderError
  const draw = useMemo(() => createDraw(definition, build, { size, radii }, reversedDepth, setShaderError), [definition, build, size, radii, reversedDepth])
  const [fade] = useState(createEdgeFade)
  const [compiled, setCompiled] = useState(false)
  useEffect(() => () => draw.material.dispose(), [draw])
  useLayoutEffect(() => {
    draw.reach.value = reachOf(definition.reach, options)
    draw.shade.update?.(options)
  }, [draw, definition, options])
  const canFollow = useRef(true)
  const follows = useCallback((canStand: boolean) => {
    canFollow.current = canStand
    if (!canStand) warnCannotFollow(definition.name, 'whose material moves its corners in the shader')
  }, [definition])
  useLayoutEffect(() => (canvasKey && isSurfaceLight(canvasKey) ? attachSurfaceLight(canvasKey, invalidate) : undefined), [canvasKey, invalidate])
  useLayoutEffect(() => holdLanding(() => fade.holdsLanding(performance.now())), [holdLanding, fade])

  const writeFrame = useLatest((frame: Parameters<Parameters<typeof frames.subscribe>[0]>[0]) => {
    draw.strength.value = fade.step({ ...frame, canvasMayDraw: frame.canvasMayDraw && compiled && canFollow.current })
    const { camera } = frame
    if (canvasKey && camera instanceof THREE.PerspectiveCamera) {
      const key = keyOf(canvasKey)
      const placed = placeKeyLight(frame, camera, key)
      if (placed) draw.key.position.value.copy(placed.position)
      draw.key.color.value.setRGB(...hexToLinearRgb(key.color ?? KEY_COLOR))
      draw.key.brightness.value = placed ? (key.brightness ?? 1) : 0
    } else draw.key.brightness.value = 0
    // A microtask, because a demand canvas counts this frame off after its draw.
    if (fade.moving() || (definition.animated && canFollow.current)) queueMicrotask(invalidate)
  })
  useLayoutEffect(() => frames.subscribe((frame) => writeFrame.current(frame)), [frames, writeFrame])
  // New values, and pipelines just built, draw a frame under them.
  useEffect(() => invalidate(), [invalidate, options, canvasKey, compiled])
  return <BesideMesh draw={draw} place={place} custom={custom} drawsColor={drawsColor} holdDraw={holdDraw} frontMesh={frontMesh} useCompiled={useCompiled} onCompiled={setCompiled} onFollow={follows} />
}
