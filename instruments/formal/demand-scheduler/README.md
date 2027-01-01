# Demand Scheduler Formal Model

TLA+ specification of Munari's `/gpu` `SurfaceCanvas` demand scheduler and frame-in-flight limiter.

## Mapping to production code

| Model symbol | Production owner |
| --- | --- |
| `MaxFramesInFlight = 2` | `packages/core/src/transfer/framesInFlight.ts` (`MAX_FRAMES_IN_FLIGHT`) |
| `DrawsWithinLimit(f)` | `drawsWithinLimit(framesInFlight)` (`f < 2`) |
| `DrawsBeforePaintWithinLimit(f)` | `drawsBeforePaintWithinLimit(framesInFlight)` (`f <= 2`) |
| `ScheduleAction` / `RunRafDraw` / `GpuComplete` | `packages/react/src/gpu/SurfaceCanvas.tsx` (`schedule`, `drawWithinLimit`, `onFrameComplete`) |
| `DrawBeforePaint` / `RunMicrotaskDraw` | `packages/react/src/gpu/SurfaceCanvas.tsx` (`drawBeforePaint`) |
| `DisposeRenderer` / `RemountRenderer` | `packages/react/src/gpu/SurfaceCanvas.tsx` (`endRenderer`, `handleLoss`) |

## Running TLC (when `tla2tools.jar` is installed)

```sh
java -cp /path/to/tla2tools.jar tlc2.TLC \
  -config instruments/formal/demand-scheduler/DemandScheduler.cfg \
  instruments/formal/demand-scheduler/DemandScheduler.tla
```

## Executable TypeScript check

`tla2tools.jar` is not installed by default in CI or on dev machines. The companion controlled-schedule protocol explorer runs directly against the real `<SurfaceCanvas frameloop="demand" />`, `host`, and `createGpuRenderer` modules via Vitest:

```sh
npm test -- packages/react/src/gpu/demandSchedulerProtocol.test.tsx
```

It verifies:
1. Ordinary rAF draws respect `MAX_FRAMES_IN_FLIGHT = 2` and resume cleanly when `onSubmittedWorkDone` resolves.
2. `drawBeforePaint` submits at most 1 frame past `MAX_FRAMES_IN_FLIGHT` (up to 3), cancels stale rAF callbacks, and falls back to `schedule()` at 3.
3. Bounded schedule interleavings of invalidation, rAF ticks, GPU completions, and `drawBeforePaint` never lose wakes and always quiesce when claims and partial flags clear.
4. Post-dispose and post-device-loss completions and microtasks trigger zero draws and leave zero stuck holds or claims.
5. Deliberate faults (leaked `claimWork()`, permanently blocked `onSubmittedWorkDone`) trip the quiescence and liveness assertions.
