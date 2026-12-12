// The marble hand's light rig — the key light, the exposure, and the plane that catches the hand's shadow.
//
// The law: shadows are switched by the renderer's shadow map, never by the
// light, so the light keeps casting and the receiver keeps a live shadow node.

import { useLayoutEffect, useRef } from 'react'
import { useThree } from '@react-three/fiber'
import * as THREE from 'three'
import { PAGE_SHADOW_OPACITY } from './marbleHandPose'
import { type MarbleHandTuning } from './marbleHandTuning'

export const IGNORE_RAYCAST: THREE.Object3D['raycast'] = () => {}

export function ShadowReceiver({ visible }: { visible: boolean }) {
  const size = useThree((state) => state.size)
  return (
    <mesh name="marble-hand-shadow-receiver" visible={visible} receiveShadow raycast={IGNORE_RAYCAST}>
      <planeGeometry args={[size.width, size.height]} />
      <shadowMaterial transparent opacity={PAGE_SHADOW_OPACITY} depthWrite={false} />
    </mesh>
  )
}

export function MarbleLighting({ tuning }: { tuning: MarbleHandTuning }) {
  const light = useRef<THREE.DirectionalLight>(null)
  const renderer = useThree((state) => state.gl)
  const { width, height } = useThree((state) => state.size)
  const shadowFar = Math.max(1400,
    Math.hypot(tuning.lightX, tuning.lightY, tuning.lightZ) + Math.hypot(width, height))
  useLayoutEffect(() => {
    // Only the hand's materials read this, through their own tone map; the
    // renderer stays at NoToneMapping so HTML keeps its colours.
    renderer.toneMappingExposure = tuning.exposure
    renderer.shadowMap.enabled = tuning.shadowsEnabled
    renderer.shadowMap.needsUpdate = true
  }, [renderer, tuning.exposure, tuning.shadowsEnabled])
  useLayoutEffect(() => {
    light.current?.shadow.camera.updateProjectionMatrix()
  }, [width, height, shadowFar])
  return (
    <>
      <ambientLight intensity={tuning.ambientIntensity} />
      {/* Always casting: renderer.shadowMap.enabled turns shadows off. A light
          that stops casting disposes its shadow node, but the receiver, hidden
          while shadows were off, keeps a render object that still draws it.
          Turning shadows back on then threw on the null map (three.js#34942). */}
      <directionalLight
        ref={light}
        name="marble-hand-key-light"
        castShadow
        color={tuning.lightColor}
        intensity={tuning.keyIntensity}
        position={[tuning.lightX, tuning.lightY, tuning.lightZ]}
        shadow-mapSize-width={tuning.shadowMapSize}
        shadow-mapSize-height={tuning.shadowMapSize}
        shadow-intensity={tuning.shadowIntensity}
        shadow-radius={tuning.shadowRadius}
        shadow-camera-left={-width * 0.55}
        shadow-camera-right={width * 0.55}
        shadow-camera-top={height * 0.58}
        shadow-camera-bottom={-height * 0.58}
        shadow-camera-near={20}
        shadow-camera-far={shadowFar}
        shadow-normalBias={0.8}
      />
    </>
  )
}

