// Route conditions — what one frame's inputs say about riding, before the
// kernel's verdict (decisions.md #39).
//
// The law: the conditions that read no layout are asked first, and the pose is
// measured only when they allow the native route.
//
// Ownership: this module reads. surfaceNativeRoute.ts hands what it reads to the
// kernel and applies the verdict.

import { poseOnScreen, surfacePose, type SurfacePose } from '@munari/core'
import { materialIsDoubleSided } from './surfacePlane'
import type { SurfaceRouteStep } from './surfaceNativeRoute'

/**
 * Measure the geometric conditions: project the pose, then judge facing and
 * on-screen. Only called once the cheap conditions have already allowed
 * native — a rect read forces layout, so this is not free.
 */
export function measurePose(input: SurfaceRouteStep, pose: SurfacePose) {
  const view = input.glCanvas.ownerDocument.defaultView
  const rect = input.glCanvas.getBoundingClientRect()
  input.camera.updateMatrixWorld()
  if(!input.renderMatrix)input.mesh.updateWorldMatrix(true, false)
  surfacePose(
    {
      contentWidth: input.contentWidth,
      contentHeight: input.contentHeight,
      mirrorU: false,
      model: (input.renderMatrix ?? input.mesh.matrixWorld).elements,
      view: input.camera.matrixWorldInverse.elements,
      projection: input.camera.projectionMatrix.elements,
      viewportLeft: rect.left,
      viewportTop: rect.top,
      viewportWidth: rect.width,
      viewportHeight: rect.height,
    },
    pose,
  )
  return {
    facing: pose.frontFacing || materialIsDoubleSided(input.mesh),
    onScreen: view !== null && poseOnScreen(pose, view.innerWidth, view.innerHeight),
  }
}

/** The native route's conditions that read no layout. */
export function couldRide(
  input: SurfaceRouteStep,
  conditions: { hearing: boolean; planar: boolean; exclusiveSource: boolean },
  hasRig: boolean,
): boolean {
  return input.request === 'auto' && input.capable && conditions.hearing &&
    conditions.planar && conditions.exclusiveSource && hasRig
}
