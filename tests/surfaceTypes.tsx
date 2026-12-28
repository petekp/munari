// Compile-only contracts for the public API; included by the root TypeScript program.
import './surfaceViewTypes'
import type { ComponentProps } from 'react'
import {
  Surface, SceneSurface, SurfaceCanvas, createSurface, useSurfaceHandle,
  useSurfaceStatus, useSurfaceRefresh, useSurfaceDriver, useSurfaceMotion, useFreezeSurface, useSurfaceProgress, useCaptureSupport, supportsCapture,
  useElementCapture, CaptureContent, useCaptureHandle, usePageTarget, useSurfaceBeforeRender,
  type SurfaceHandle, type SurfacePresentation, type SurfaceDestination, type SurfaceProps,
  type SurfaceStatus, type SurfaceStatusCode, type SurfaceQuality, type SurfaceQualityLevel, type SurfaceQualitySettings, type CaptureContentProps, type SurfaceFinish, type SurfaceLighting, createSurfaceLight, type SurfaceChromeState,
  type FocusSceneProps, type FocusGroupProps, type Viewport, type Dir, type SurfacePartId, type PointerRouteRequest,
  type LoadingEntry, type SurfaceRefusalCode, type SurfaceControls, type CaptureTransitionOptions,
} from '@petepetrash/munari'
import {
  FrameSurface, bakeEnvironment, useBakedEnvironment, EnvironmentSourceError,
  type FrameSource, type PresentationRequirement, type BakedEnvironment, type BakedEnvironmentControl, type EnvironmentSource, type EnvironmentFaceSize,
} from '@petepetrash/munari/advanced'
import {
  Surface as GpuSurface,
  SurfaceCanvas as GpuSurfaceCanvas,
  createDynamicManifestDriver,
  formatSurfaceStatusReason,
  importExternalVideoTexture,
  unlitSurfaceManifest,
  type CreateDynamicManifestDriverOptions,
  type DynamicExternalTextureSlot,
  type DynamicSurfaceTextureSlot,
  type DynamicTexture2DSlot,
  type DynamicVideoCopySlot,
  type DynamicTextureSlot,
  type SurfaceLiveFallback,
  type SurfaceStatus as GpuSurfaceStatus,
  type SurfacePresentation as GpuSurfacePresentation,
  type SurfaceStatusCode as GpuSurfaceStatusCode,
  type SurfaceSoftwareRendering,
  type SurfaceFrameContext as GpuSurfaceFrameContext,
  type SurfaceProps as GpuSurfaceProps,
  type GpuMaterial,
  type MaterialManifest as GpuMaterialManifest,
  type SurfaceTexture as GpuSurfaceTexture,
} from '@petepetrash/munari/gpu'
import { MeshBasicNodeMaterial, type WebGPURenderer } from 'three/webgpu'
import type { CubeTexture, Scene, Texture, Vector3 } from 'three'

declare const frame: FrameSource
type Same<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false
const bothEntriesShareStatus: [Same<SurfaceStatus, GpuSurfaceStatus>, Same<SurfacePresentation, GpuSurfacePresentation>, Same<SurfaceStatusCode, GpuSurfaceStatusCode>] = [true, true, true]
void bothEntriesShareStatus
const gpuFrameSharesPresentation: Same<GpuSurfaceFrameContext['presentation'], GpuSurfacePresentation> = true
void gpuFrameSharesPresentation
declare const rootPresentationCallback: NonNullable<SurfaceControls['onPresentationChange']>
const gpuTakesRootCallback: GpuSurfaceProps['onPresentationChange'] = rootPresentationCallback
void gpuTakesRootCallback
declare const anyStatus: SurfaceStatus
if (!anyStatus.supported) void formatSurfaceStatusReason(anyStatus.reason)
// @ts-expect-error A supported status names no refusal.
if (anyStatus.supported) void formatSurfaceStatusReason(anyStatus.reason)
declare const loadingEntry: LoadingEntry
if (loadingEntry.status === 'unavailable') { const refusal: SurfaceRefusalCode = loadingEntry.reason; void refusal }
if (loadingEntry.status === 'shown' && loadingEntry.presentation === 'page' && loadingEntry.reason) void formatSurfaceStatusReason(loadingEntry.reason)
// @ts-expect-error A page presentation that was not asked into the scene names no refusal.
if (loadingEntry.status === 'shown' && loadingEntry.presentation === 'page') void formatSurfaceStatusReason(loadingEntry.reason)
declare const presentation: PresentationRequirement
declare const handle: SurfaceHandle
declare const detached: HTMLElement
declare const canvas: HTMLCanvasElement
const geometry = <planeGeometry args={[1,1]} />

;<SurfaceCanvas id="example" />
;<Surface inScene={false} canvasId="example" name="card" onPresentationChange={value=>{const hold:SurfacePresentation=value;void hold}} onMotionComplete={value=>{const destination:SurfaceDestination=value;void destination}} onFreezeChange={frozen=>{const flag:boolean=frozen;void flag}}><button>One live instance</button></Surface>
;<Surface.Root inScene={false} canvasId="example"><Surface.HTML><button>Page content</button></Surface.HTML></Surface.Root>
;<SceneSurface.Root canvasId="example"><SceneSurface.HTML size={[100,80]}><button>Scene content</button></SceneSurface.HTML><SceneSurface.Mesh/></SceneSurface.Root>
// @ts-expect-error canvasId identifies a host; it does not take a canvas element.
;<Surface inScene={false} canvasId={document.createElement('canvas')}><button>Wrong value</button></Surface>
;<FrameSurface frame={frame} onFrameDrawn={receipt=>void receipt.frame.generation} presentation={presentation} onPresented={receipt=>void receipt.presentationRevision}>{geometry}</FrameSurface>
// @ts-expect-error The frame adapter owns its draw fence.
;<FrameSurface frame={frame} onBeforeRender={()=>{}}>{geometry}</FrameSurface>
// @ts-expect-error A basic Surface contains HTML, rather than a separate source prop.
;<Surface inScene={false} source={<div/>}><div/></Surface>
// @ts-expect-error Renderer intent is a boolean, not a destination string.
;<Surface inScene="scene"><div/></Surface>
// @ts-expect-error Custom materials belong on the scene mesh.
;<Surface inScene material="none"><div/></Surface>
// @ts-expect-error The high-level Surface requires its boolean intent.
;<Surface><div/></Surface>
// @ts-expect-error One owner supplies the identity.
;<Surface inScene surface={handle} name="duplicate"><div/></Surface>
// @ts-expect-error A SceneSurface needs explicit dimensions.
;<SceneSurface><div/></SceneSurface>
// @ts-expect-error Size has two dimensions.
;<SceneSurface size={[10,20,30]}><div/></SceneSurface>
// @ts-expect-error Frame input has its own adapter.
;<Surface inScene frame={frame}><div/></Surface>

void createSurface();void createSurface('card')
// @ts-expect-error A handle owns identity, not renderer intent.
void createSurface('card',{inScene:true})
// @ts-expect-error The name is a string, not an options bag.
void createSurface({name:'card'})
const basicProps: SurfaceProps={inScene:false,children:<div/>}
const inferredProps: ComponentProps<typeof Surface>=basicProps
void inferredProps
function Observations() {
  const own=useSurfaceHandle('explicit')
  const refresh: () => void = useSurfaceRefresh(own)
  const refreshEnclosing: () => void = useSurfaceRefresh()
  void [refresh, refreshEnclosing]
  const state: SurfaceStatus = useSurfaceStatus(own)
  const frozen:boolean=useFreezeSurface(own);void frozen
  const hold: SurfacePresentation=state.presentation
  const raw:number=useSurfaceProgress(own).get()
  const eased:number=useSurfaceProgress(own).eased()
  useSurfaceDriver(({target,progress})=>target==='scene'?progress:0,own)
  useSurfaceDriver(null,own)
  const motion=useSurfaceMotion(({position,target,scenePresented,dtMs})=>scenePresented?Math.min(target,position+dtMs/1000):0,own)
  const position:number=motion.get()
  void useCaptureSupport();void supportsCapture();void [hold,raw,eased,position]
  // @ts-expect-error Canvas is not a public destination.
  const oldDestination:SurfaceDestination='canvas'
  void oldDestination
  return <Surface surface={own} inScene={false}><div/></Surface>
}
void Observations

function ContentCompositionExamples() {
  const attached = useElementCapture()
  const following = useElementCapture({ live: true, exclude: '.preview' })
  void following
  const authored = useCaptureHandle()
  const hidden = Math.random() > 0.5
  // @ts-expect-error A callback ref is returned by this hook; a plain ref object is not an options object.
  useElementCapture({ current: null })
  // @ts-expect-error Hidden sources cannot obtain a size from their page layout.
  const unmeasured = <Surface.HTML hidden={hidden}><p>Measured elsewhere</p></Surface.HTML>
  // @ts-expect-error Scene-only content needs an authored size.
  const sceneSize = <SceneSurface.HTML><p>Panel</p></SceneSurface.HTML>
  void [unmeasured, sceneSize]
  return <>
    <article ref={attached.ref}>Native article</article>
    <CaptureContent capture={authored} size={[320,180]}><p>Authored source</p></CaptureContent>
    <Surface inScene={false}><button>Native stateful content</button></Surface>
    <Surface.Root inScene={false}>
      <Surface.HTML part="first"><button>First part</button></Surface.HTML>
      <Surface.HTML part="second" hidden={hidden} size={[320,180]}><button>Second part</button></Surface.HTML>
      <Surface.Scene>
        <Surface.Mesh part="first"><Surface.Anchor name="control"><mesh/></Surface.Anchor></Surface.Mesh>
        <Surface.Mesh part="second" placement="manual" geometry={<planeGeometry args={[320,180]}/>}/>
      </Surface.Scene>
    </Surface.Root>
  </>
}
void ContentCompositionExamples

;<Surface.Root inScene={false}>
  <Surface.HTML as="span" layout="reflow"><span>Inline word</span></Surface.HTML>
  <Surface.Scene><Surface.Mesh part="first" sampledParts={['second']} /></Surface.Scene>
</Surface.Root>
;<SceneSurface.Root><SceneSurface.HTML element={detached} size={[100, 80]} /><SceneSurface.Mesh /></SceneSurface.Root>
// @ts-expect-error An element source and authored children are mutually exclusive.
;<SceneSurface.HTML element={detached} size={[100, 80]}><span>Second source</span></SceneSurface.HTML>
// @ts-expect-error Layout behavior is an explicit policy, not a freeform CSS value.
;<Surface.HTML layout="none"><span>Word</span></Surface.HTML>
declare const captureForTypes: ReturnType<typeof useCaptureHandle>
// @ts-expect-error Source styling belongs on the content; page-only styling has an explicit name.
;<Surface.HTML className="card"><div>Card</div></Surface.HTML>
;<Surface.HTML pageClassName="slot"><div className="card">Card</div></Surface.HTML>
;<CaptureContent capture={captureForTypes} element={detached} size={[100, 80]} />
// @ts-expect-error An authored capture has one content owner.
;<CaptureContent capture={captureForTypes} element={detached} size={[100, 80]}><div /></CaptureContent>

// @ts-expect-error Only the mesh that draws these pixels can report their source coverage.
;<Surface.Mesh presentation="manual" sampledParts={['second']} />
;<Surface.Mesh material={new MeshBasicNodeMaterial()} />
;<Surface.Mesh material={<meshBasicMaterial />} />
// @ts-expect-error The pointer gate swallows the click after a press, so onClick never fires.
;<Surface.Mesh onClick={()=>{}} />
function PageTargetExample() {
  const target = usePageTarget()
  return <>
    <article ref={target.ref} />
    <Surface.Root inScene={false}>
      <Surface.HTML target={target}><input defaultValue="Keeps focus" /></Surface.HTML>
      <Surface.Scene><Surface.Mesh><FrameCompanionExample /></Surface.Mesh></Surface.Scene>
    </Surface.Root>
  </>
}
function FrameCompanionExample() {
  useSurfaceBeforeRender(frame => {
    const drawing: boolean = frame.canvasMayDraw
    const x: number = frame.mesh.matrixWorld.elements[12]!
    const rect: DOMRect = frame.canvas.getBoundingClientRect()
    void [drawing, x, rect]
  })
  return null
}
void PageTargetExample

// @ts-expect-error A supplied handle already owns its diagnostic name.
;<Surface.Root surface={handle} name="duplicate-name" inScene={false}><Surface.HTML><div/></Surface.HTML></Surface.Root>

const customProducer = {
  canvas,
  format: { colorSpace: 'srgb', premultiplyAlpha: false },
  currentFrame: () => ({ sourceId: 1, generation: 0 }),
  subscribe: () => () => {},
} satisfies FrameSource
;<FrameSurface frame={customProducer}>{geometry}</FrameSurface>

// @ts-expect-error FrameSurface owns the callback that issues draw receipts.
;<FrameSurface frame={frame} onAfterRender={()=>{}}>{geometry}</FrameSurface>
// @ts-expect-error Surface.Mesh owns preparation before a draw.
;<Surface.Mesh onBeforeRender={()=>{}} />
// @ts-expect-error Surface.Mesh owns evidence after a draw.
;<Surface.Mesh onAfterRender={()=>{}} />
// @ts-expect-error A shared canvas cannot hide all Surfaces through caller opacity.
;<SurfaceCanvas style={{ opacity: 0 }} />
// @ts-expect-error A shared canvas owns visibility.
;<SurfaceCanvas style={{ visibility: 'hidden' }} />
// @ts-expect-error A shared canvas owns pointer routing.
;<SurfaceCanvas style={{ pointerEvents: 'none' }} />
;<SurfaceCanvas style={{ width: '100%', height: 300 }} />
// @ts-expect-error Native visibility follows the accepted renderer hold.
;<Surface.HTML pageStyle={{ visibility: 'hidden' }}><div /></Surface.HTML>
// @ts-expect-error Native input follows the accepted renderer hold.
;<Surface.HTML pageStyle={{ pointerEvents: 'none' }}><div /></Surface.HTML>
// @ts-expect-error Page layout is controlled through layout and hidden.
;<Surface.HTML pageStyle={{ display: 'none' }}><div /></Surface.HTML>
;<Surface.HTML pageStyle={{ margin: 12 }}><div /></Surface.HTML>
// @ts-expect-error The handle cannot write renderer intent.
void handle.request

function ExportedTypeErgonomics(
  captureProps: CaptureContentProps,
  finish: SurfaceFinish,
  lighting: SurfaceLighting,
  chromeState: SurfaceChromeState,
  focusSceneProps: FocusSceneProps,
  focusGroupProps: FocusGroupProps,
  viewport: Viewport,
  dir: Dir,
  partId: SurfacePartId,
  routeRequest: PointerRouteRequest,
  quality: SurfaceQuality,
  qualityLevel: SurfaceQualityLevel,
  qualitySettings: SurfaceQualitySettings,
) {
  void [captureProps, finish, lighting, chromeState, focusSceneProps, focusGroupProps, viewport, dir, partId, routeRequest, quality, qualityLevel, qualitySettings]
}
void ExportedTypeErgonomics

const pointerLight = createSurfaceLight({ follow: 'pointer', z: 480 })
;<SurfaceCanvas lighting={{ key: pointerLight, rim: false }} />
;<SurfaceCanvas lighting={{ key: { color: '#ffd9a0' }, rim: { direction: 90, elevation: 20, color: '#a0c8ff' } }} />
pointerLight.set({ color: '#ffd9a0' })
// @ts-expect-error A direction is degrees, not a side's name.
;<SurfaceCanvas lighting={{ rim: { direction: 'left' } }} />
;<SurfaceCanvas lighting="none" />
;<SurfaceCanvas quality="medium" />
;<SurfaceCanvas quality={{ renderScale: 0.6 }} dpr={[1, 2]} />
// @ts-expect-error The levels are high, medium and low.
;<SurfaceCanvas quality="ultra" />
// @ts-expect-error renderScale is the only setting.
;<SurfaceCanvas quality={{ msaa: 2 }} />
;<Surface.Root inScene finish={{ color: '#1d4e89', coat: { amount: 1, roughness: 0.05 } }}><Surface.HTML><div /></Surface.HTML></Surface.Root>
// @ts-expect-error A layer is one object, not a bare amount.
;<Surface.Root inScene finish={{ coat: 1 }}><Surface.HTML><div /></Surface.HTML></Surface.Root>

const liveFallback: SurfaceLiveFallback = 'page'
const softwareRendering: SurfaceSoftwareRendering = 'allow'
;<SurfaceCanvas softwareRendering={softwareRendering} />
;<Surface inScene live liveFallback={liveFallback}><div /></Surface>
// @ts-expect-error The root Surface takes live; refresh belongs to the /gpu Surface.
;<Surface inScene refresh="live" liveFallback="page"><div /></Surface>
;<GpuSurfaceCanvas softwareRendering={softwareRendering}>
  <GpuSurface refresh="live" liveFallback={liveFallback} onStatusChange={({ reason }: GpuSurfaceStatus) => {
    if (reason) void formatSurfaceStatusReason(reason)
  }}><div /></GpuSurface>
</GpuSurfaceCanvas>
// @ts-expect-error SceneSurface has no page presentation for liveFallback.
;<SceneSurface.HTML size={[100, 80]} live liveFallback="page"><div /></SceneSurface.HTML>

declare const videoEl: HTMLVideoElement
declare const gpuDevice: GPUDevice
const tex2dSlot: DynamicTexture2DSlot = { textureBinding: 1, samplerBinding: 2, getView: () => null }
const extVideoSlot: DynamicExternalTextureSlot = {
  kind: 'external-texture',
  textureBinding: 5,
  colorSpace: 'srgb',
  getSource: () => videoEl,
}
const copyVideoSlot: DynamicVideoCopySlot = {
  kind: 'video-copy',
  textureBinding: 6,
  samplerBinding: 7,
  colorSpace: 'srgb',
  getSource: () => videoEl,
}
const gpuSlots: readonly DynamicTextureSlot[] = [tex2dSlot, extVideoSlot, copyVideoSlot]
const extOpts: CreateDynamicManifestDriverOptions<Record<string, never>> = {
  fallback: unlitSurfaceManifest,
}
void createDynamicManifestDriver(unlitSurfaceManifest, gpuSlots, extOpts)
void importExternalVideoTexture(gpuDevice, videoEl, 'srgb')
// @ts-expect-error External video slots read sources via getSource, not 2D getView.
const badExtSlot: DynamicExternalTextureSlot = { kind: 'external-texture', textureBinding: 5, getView: () => null }
// @ts-expect-error External video slots use textureSampleBaseClampToEdge and do not accept mipmapFilter.
const badExtMip: DynamicExternalTextureSlot = { kind: 'external-texture', textureBinding: 5, mipmapFilter: 'linear', getSource: () => videoEl }
// @ts-expect-error Ordinary 2D texture slots read views via getView, not getSource.
const bad2dSlot: DynamicTexture2DSlot = { textureBinding: 5, getSource: () => videoEl }
// @ts-expect-error Video copy slots read sources via getSource, not 2D getView.
const badCopySlot: DynamicVideoCopySlot = { kind: 'video-copy', textureBinding: 6, getView: () => null }
void [badExtSlot, badExtMip, bad2dSlot, badCopySlot]

type LensUniforms = { readonly tint: number; readonly incomingBox: readonly [number, number, number, number] }
declare const lensManifest: GpuMaterialManifest<LensUniforms>
declare const lensMaterial: GpuMaterial
declare const lentTexture: { readonly current: GpuSurfaceTexture | null }
const lentSlot: DynamicSurfaceTextureSlot<'incomingBox'> = { kind: 'surface-texture', textureBinding: 2, samplerBinding: 1, texture: lentTexture, boxUniform: 'incomingBox' }
const lensDriver = createDynamicManifestDriver(lensManifest, [lentSlot])
lensDriver.writeUniforms(lensMaterial, { tint: 1 })
// @ts-expect-error The slot writes incomingBox itself.
lensDriver.writeUniforms(lensMaterial, { tint: 1, incomingBox: [0, 0, 1, 1] })
// @ts-expect-error A box goes into a 4-float uniform, and tint is one float.
void createDynamicManifestDriver(lensManifest, [{ kind: 'surface-texture', textureBinding: 2, texture: lentTexture, boxUniform: 'tint' }])

const playsUnderReducedMotion: CaptureTransitionOptions = { reducedMotion: 'play' }
// @ts-expect-error A capture transition skips or plays; 'rest' is the rest clock's value.
const restIsNotATransitionValue: CaptureTransitionOptions = { reducedMotion: 'rest' }
void [playsUnderReducedMotion, restIsNotATransitionValue]

declare const envRenderer: WebGPURenderer
declare const envScene: Scene
declare const envTexture: Texture
declare const envCube: CubeTexture
declare const envPosition: Vector3
const sceneSource: EnvironmentSource = { kind: 'scene', scene: envScene, position: envPosition, near: 1, far: 200 }
const faceSize: EnvironmentFaceSize = 64
const baked: Promise<BakedEnvironment> = bakeEnvironment(envRenderer, { kind: 'cube', texture: envCube }, { faceSize, blurRadians: 0.04, signal: new AbortController().signal })
function BakedEnvironmentExample() {
  const control: BakedEnvironmentControl = useBakedEnvironment(sceneSource, { live: { maxBakesPerSecond: 30 }, afterBake: (texture: Texture) => void texture, onError: (error: Error) => void error })
  control.markChanged()
  return null
}
void [baked, BakedEnvironmentExample, new EnvironmentSourceError('missing image') instanceof Error]
// @ts-expect-error A face is one of three's PMREM sizes.
void bakeEnvironment(envRenderer, { kind: 'equirect', texture: envTexture }, { faceSize: 100 })
// @ts-expect-error Position, near and far belong to a scene source.
const placedTexture: EnvironmentSource = { kind: 'equirect', texture: envTexture, position: envPosition }
// @ts-expect-error A cube source takes a cube texture.
const flatCube: EnvironmentSource = { kind: 'cube', texture: envTexture }
void [placedTexture, flatCube]
