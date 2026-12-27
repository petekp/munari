// Finish layer code — the chunk each finish layer's shader code loads in,
// fetched the first time a finish on the page uses that layer.
//
// The law: a page downloads the shader code of the layers its finishes use,
// and no other. Each layer with nodes of its own is a module imported here
// and nowhere else, so the bundler gives it a chunk; every relief kind is
// one, since each compiles its own noise. Coat and anisotropy are three's
// own lobes, switched on by setting a node (finishNodes.ts), and have no
// code to defer. A material builds only once every chunk its layers name has
// loaded: until then SurfaceFinishMaterial.tsx holds the first compile, or
// keeps drawing the material it has. A chunk that fails to load makes the
// code of every set of layers that names it 'unavailable' until a retry loads
// it. A mounted finish keeps asking for the chunks it needs.
//
// To add a layer: put its nodes in a module that imports only three and
// other layer modules, list it in LAYERS under the layer's name, name
// it in layerChunksOf, and read it in finishNodes.ts through chunkCode.
//
// Ownership: this module owns which chunks a finish needs, and lazyModule.ts
// each chunk's load and retries. finishNodes.ts reads the code.

import { useCallback, useEffect, useSyncExternalStore } from 'react'

import { keepLoading, lazyModule, type LazyModule, type LazyModuleState } from '@munari/core'
import type { FinishLayers } from './finishUniforms'

const layerFailure = (layer: string) => `the ${layer} finish layer could not load, so finishes that use it keep their page look.`

const LAYERS = {
  film: lazyModule(() => import('./finishFilm'), layerFailure('film')),
  sheen: lazyModule(() => import('./finishSheen'), layerFailure('sheen')),
  scatter: lazyModule(() => import('./finishScatter'), layerFailure('scatter')),
  crackle: lazyModule(() => import('./finishCrackle'), layerFailure('crackle')),
  transmission: lazyModule(() => import('./finishTransmission'), layerFailure('transmission')),
  'orange-peel': lazyModule(() => import('./finishReliefOrangePeel'), layerFailure('orange-peel')),
  brushed: lazyModule(() => import('./finishReliefBrushed'), layerFailure('brushed')),
  pile: lazyModule(() => import('./finishReliefPile'), layerFailure('pile')),
  glaze: lazyModule(() => import('./finishReliefGlaze'), layerFailure('glaze')),
  crumple: lazyModule(() => import('./finishReliefCrumple'), layerFailure('crumple')),
  fiber: lazyModule(() => import('./finishReliefFiber'), layerFailure('fiber')),
  dots: lazyModule(() => import('./finishReliefDots'), layerFailure('dots')),
  honeycomb: lazyModule(() => import('./finishReliefHoneycomb'), layerFailure('honeycomb')),
}

type LayerChunk = keyof typeof LAYERS
type ChunkCode<Chunk extends LayerChunk> = (typeof LAYERS)[Chunk] extends LazyModule<infer Code> ? Code : never

/** The code of a finish's layers, by layer name. */
export type FinishLayerCode = { readonly [Chunk in LayerChunk]?: ChunkCode<Chunk> }

// One object per set of layers, so a material memoized on it holds.
const completeCode = new Map<string, FinishLayerCode>()

function layerChunksOf(layers: FinishLayers): LayerChunk[] {
  const chunks: LayerChunk[] = []
  if (layers.film) chunks.push('film')
  if (layers.sheen) chunks.push('sheen')
  if (layers.scatter) chunks.push('scatter')
  if (layers.crackle) chunks.push('crackle')
  if (layers.transmission) chunks.push('transmission')
  if (layers.detail !== null) chunks.push(layers.detail)
  return chunks
}

// SAFETY: `key` joins names from layerChunksOf, which are LayerChunks.
const chunksIn = (key: string) => (key ? key.split(' ') : []) as LayerChunk[]

function layerCodeState(key: string): LazyModuleState<FinishLayerCode> {
  const cached = completeCode.get(key)
  if (cached) return cached
  const chunks = chunksIn(key)
  const states = chunks.map((chunk) => LAYERS[chunk].state())
  if (states.includes('unavailable')) return 'unavailable'
  if (states.includes(null)) return null
  const code: FinishLayerCode = Object.assign({}, ...chunks.map((chunk, index) => ({ [chunk]: states[index] })))
  completeCode.set(key, code)
  return code
}

/** The code `layers` compiles, null until all of it has loaded, or 'unavailable' while a chunk it needs has failed. Loads what is missing. */
export function useFinishLayerCode(layers: FinishLayers | null): LazyModuleState<FinishLayerCode> {
  const key = layers ? layerChunksOf(layers).join(' ') : ''
  useEffect(() => {
    const stops = chunksIn(key).map((chunk) => keepLoading<ChunkCode<LayerChunk>>(LAYERS[chunk]))
    return () => { for (const stop of stops) stop() }
  }, [key])
  const subscribe = useCallback((listener: () => void) => {
    const stops = chunksIn(key).map((chunk) => LAYERS[chunk].subscribe(listener))
    return () => { for (const stop of stops) stop() }
  }, [key])
  return useSyncExternalStore(subscribe, () => layerCodeState(key), () => null)
}

/** A layer's loaded code; a layer built before its chunk landed is a bug in the caller. */
export function chunkCode<Code>(code: Code | undefined, layer: string): Code {
  if (code === undefined) throw new Error(`munari: the ${layer} finish layer was built before its code loaded.`)
  return code
}
