// Frameloop switching — a SurfaceCanvas moves between its idle mode and
// `always` at work-claim edges without restarting R3F's clock.
import type { CanvasProps, RootState } from '@react-three/fiber'

/**
 * Switch R3F's frameloop mode without restarting its clock.
 *
 * `setFrameloop` in @react-three/fiber 9.8.1 restarts the shared clock
 * (`clock.elapsedTime = 0`) on every call, changed mode or not. A demand
 * canvas switches to `always` and back at every work-claim edge, twice per
 * capture, so a scene that poses itself as a function of `clock.elapsedTime`
 * would snap to its first frame at each one (measured 2026-09-11: 20 restarts
 * in a 24-step mouse sweep). An unchanged mode is not re-applied, as in R3F's
 * own prop re-apply; a changed one keeps the elapsed time up to the switch.
 */
export function settleFrameloop(
  state: Pick<RootState, 'frameloop' | 'setFrameloop' | 'clock'>,
  mode: NonNullable<CanvasProps['frameloop']>,
) {
  if (state.frameloop === mode) return
  const { clock } = state
  // A stopped clock (`never`) is advanced by R3F's `advance`; reading it
  // through getElapsedTime would start it.
  const elapsed = clock.running ? clock.getElapsedTime() : clock.elapsedTime
  state.setFrameloop(mode)
  clock.elapsedTime = elapsed
}
