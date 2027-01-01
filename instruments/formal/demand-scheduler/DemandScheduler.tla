-------------------------- MODULE DemandScheduler --------------------------
EXTENDS Naturals

CONSTANTS
    MaxFramesInFlight,
    MaxClaims,
    MaxInvalidations,
    MaxGenerations

VARIABLES
    framesInFlight,
    scheduled,
    rafPending,
    gpuWaitPending,
    gpuWaitGen,
    drawQueued,
    drawQueuedGen,
    workClaims,
    partial,
    disposed,
    generation,
    invalidationSeq,
    lastRenderedSeq,
    lastDrawKind

vars == <<
    framesInFlight,
    scheduled,
    rafPending,
    gpuWaitPending,
    gpuWaitGen,
    drawQueued,
    drawQueuedGen,
    workClaims,
    partial,
    disposed,
    generation,
    invalidationSeq,
    lastRenderedSeq,
    lastDrawKind
>>

DrawsWithinLimit(f) == f < MaxFramesInFlight
DrawsBeforePaintWithinLimit(f) == f <= MaxFramesInFlight

TypeOK ==
    /\ framesInFlight \in 0..(MaxFramesInFlight + 1)
    /\ scheduled \in BOOLEAN
    /\ rafPending \in BOOLEAN
    /\ gpuWaitPending \in BOOLEAN
    /\ gpuWaitGen \in 0..MaxGenerations
    /\ drawQueued \in BOOLEAN
    /\ drawQueuedGen \in 0..MaxGenerations
    /\ workClaims \in 0..MaxClaims
    /\ partial \in BOOLEAN
    /\ disposed \in BOOLEAN
    /\ generation \in 1..MaxGenerations
    /\ invalidationSeq \in 0..MaxInvalidations
    /\ lastRenderedSeq \in 0..MaxInvalidations
    /\ lastDrawKind \in {"none", "ordinary", "beforePaint"}

Init ==
    /\ framesInFlight = 0
    /\ scheduled = FALSE
    /\ rafPending = FALSE
    /\ gpuWaitPending = FALSE
    /\ gpuWaitGen = 0
    /\ drawQueued = FALSE
    /\ drawQueuedGen = 0
    /\ workClaims = 0
    /\ partial = FALSE
    /\ disposed = FALSE
    /\ generation = 1
    /\ invalidationSeq = 0
    /\ lastRenderedSeq = 0
    /\ lastDrawKind = "none"

\* Helper: SurfaceCanvas.tsx schedule()
ScheduleAction ==
    /\ ~disposed
    /\ ~scheduled
    /\ (workClaims > 0 \/ partial \/ lastRenderedSeq < invalidationSeq)
    /\ scheduled' = TRUE
    /\ rafPending' = TRUE
    /\ UNCHANGED <<framesInFlight, gpuWaitPending, gpuWaitGen, drawQueued, drawQueuedGen,
                   workClaims, partial, disposed, generation, invalidationSeq, lastRenderedSeq, lastDrawKind>>

\* External invalidation (pointer, resize, scroll, or DOM paint)
Invalidate ==
    /\ ~disposed
    /\ invalidationSeq < MaxInvalidations
    /\ invalidationSeq' = invalidationSeq + 1
    /\ IF ~scheduled
       THEN /\ scheduled' = TRUE
            /\ rafPending' = TRUE
       ELSE UNCHANGED <<scheduled, rafPending>>
    /\ UNCHANGED <<framesInFlight, gpuWaitPending, gpuWaitGen, drawQueued, drawQueuedGen,
                   workClaims, partial, disposed, generation, lastRenderedSeq, lastDrawKind>>

\* SurfaceCanvas.tsx drawBeforePaint() queues a microtask before paint
DrawBeforePaint ==
    /\ ~disposed
    /\ ~drawQueued
    /\ invalidationSeq < MaxInvalidations
    /\ invalidationSeq' = invalidationSeq + 1
    /\ drawQueued' = TRUE
    /\ drawQueuedGen' = generation
    /\ UNCHANGED <<framesInFlight, scheduled, rafPending, gpuWaitPending, gpuWaitGen,
                   workClaims, partial, disposed, generation, lastRenderedSeq, lastDrawKind>>

\* Microtask queued by drawBeforePaint() runs
RunMicrotaskDraw ==
    /\ drawQueued
    /\ drawQueued' = FALSE
    /\ drawQueuedGen' = 0
    /\ IF disposed \/ drawQueuedGen # generation
       THEN UNCHANGED <<framesInFlight, scheduled, rafPending, gpuWaitPending, gpuWaitGen,
                        workClaims, partial, disposed, generation, invalidationSeq, lastRenderedSeq, lastDrawKind>>
       ELSE IF ~DrawsBeforePaintWithinLimit(framesInFlight)
            THEN \* Falls back to schedule()
                 /\ IF ~scheduled
                    THEN /\ scheduled' = TRUE
                         /\ rafPending' = TRUE
                    ELSE UNCHANGED <<scheduled, rafPending>>
                 /\ UNCHANGED <<framesInFlight, gpuWaitPending, gpuWaitGen,
                                workClaims, partial, disposed, generation, invalidationSeq, lastRenderedSeq, lastDrawKind>>
            ELSE \* Cancels pending rAF/gpuWait and renders immediately
                 /\ framesInFlight' = framesInFlight + 1
                 /\ lastRenderedSeq' = invalidationSeq
                 /\ lastDrawKind' = "beforePaint"
                 /\ IF workClaims > 0 \/ partial
                    THEN /\ scheduled' = TRUE
                         /\ rafPending' = TRUE
                         /\ gpuWaitPending' = FALSE
                         /\ gpuWaitGen' = 0
                    ELSE /\ scheduled' = FALSE
                         /\ rafPending' = FALSE
                         /\ gpuWaitPending' = FALSE
                         /\ gpuWaitGen' = 0
                 /\ UNCHANGED <<workClaims, partial, disposed, generation, invalidationSeq>>

\* requestAnimationFrame invokes drawWithinLimit()
RunRafDraw ==
    /\ rafPending
    /\ IF disposed
       THEN /\ rafPending' = FALSE
            /\ UNCHANGED <<framesInFlight, scheduled, gpuWaitPending, gpuWaitGen, drawQueued, drawQueuedGen,
                           workClaims, partial, disposed, generation, invalidationSeq, lastRenderedSeq, lastDrawKind>>
       ELSE IF ~DrawsWithinLimit(framesInFlight)
            THEN /\ rafPending' = FALSE
                 /\ gpuWaitPending' = TRUE
                 /\ gpuWaitGen' = generation
                 /\ UNCHANGED <<framesInFlight, scheduled, drawQueued, drawQueuedGen,
                                workClaims, partial, disposed, generation, invalidationSeq, lastRenderedSeq, lastDrawKind>>
            ELSE \* Submits one frame; finally block re-schedules if work remains
                 /\ framesInFlight' = framesInFlight + 1
                 /\ lastRenderedSeq' = invalidationSeq
                 /\ lastDrawKind' = "ordinary"
                 /\ IF workClaims > 0 \/ partial
                    THEN /\ scheduled' = TRUE
                         /\ rafPending' = TRUE
                    ELSE /\ scheduled' = FALSE
                         /\ rafPending' = FALSE
                 /\ UNCHANGED <<gpuWaitPending, gpuWaitGen, drawQueued, drawQueuedGen,
                                workClaims, partial, disposed, generation, invalidationSeq>>

\* GPU finishes one submitted frame; wakes any waiting onFrameComplete listener
GpuComplete ==
    /\ framesInFlight > 0
    /\ framesInFlight' = framesInFlight - 1
    /\ IF gpuWaitPending /\ ~disposed /\ gpuWaitGen = generation
       THEN /\ gpuWaitPending' = FALSE
            /\ gpuWaitGen' = 0
            /\ rafPending' = TRUE
       ELSE IF gpuWaitPending /\ (disposed \/ gpuWaitGen # generation)
            THEN /\ gpuWaitPending' = FALSE
                 /\ gpuWaitGen' = 0
                 /\ UNCHANGED rafPending
            ELSE UNCHANGED <<gpuWaitPending, gpuWaitGen, rafPending>>
    /\ UNCHANGED <<scheduled, drawQueued, drawQueuedGen, workClaims, partial, disposed,
                   generation, invalidationSeq, lastRenderedSeq, lastDrawKind>>

AcquireClaim ==
    /\ ~disposed
    /\ workClaims < MaxClaims
    /\ workClaims' = workClaims + 1
    /\ IF ~scheduled
       THEN /\ scheduled' = TRUE
            /\ rafPending' = TRUE
       ELSE UNCHANGED <<scheduled, rafPending>>
    /\ UNCHANGED <<framesInFlight, gpuWaitPending, gpuWaitGen, drawQueued, drawQueuedGen,
                   partial, disposed, generation, invalidationSeq, lastRenderedSeq, lastDrawKind>>

ReleaseClaim ==
    /\ workClaims > 0
    /\ workClaims' = workClaims - 1
    /\ UNCHANGED <<framesInFlight, scheduled, rafPending, gpuWaitPending, gpuWaitGen, drawQueued, drawQueuedGen,
                   partial, disposed, generation, invalidationSeq, lastRenderedSeq, lastDrawKind>>

TogglePartial ==
    /\ ~disposed
    /\ partial' = ~partial
    /\ IF partial' /\ ~scheduled
       THEN /\ scheduled' = TRUE
            /\ rafPending' = TRUE
       ELSE UNCHANGED <<scheduled, rafPending>>
    /\ UNCHANGED <<framesInFlight, gpuWaitPending, gpuWaitGen, drawQueued, drawQueuedGen,
                   workClaims, disposed, generation, invalidationSeq, lastRenderedSeq, lastDrawKind>>

\* Device loss or unmount ends current renderer generation cleanly
DisposeRenderer ==
    /\ ~disposed
    /\ disposed' = TRUE
    /\ scheduled' = FALSE
    /\ rafPending' = FALSE
    /\ gpuWaitPending' = FALSE
    /\ gpuWaitGen' = 0
    /\ UNCHANGED <<framesInFlight, drawQueued, drawQueuedGen, workClaims, partial,
                   generation, invalidationSeq, lastRenderedSeq, lastDrawKind>>

\* Remount after single device loss starts a fresh generation and schedules its initial frame
RemountRenderer ==
    /\ disposed
    /\ generation < MaxGenerations
    /\ disposed' = FALSE
    /\ generation' = generation + 1
    /\ framesInFlight' = 0
    /\ scheduled' = TRUE
    /\ rafPending' = TRUE
    /\ gpuWaitPending' = FALSE
    /\ gpuWaitGen' = 0
    /\ invalidationSeq' = 0
    /\ lastRenderedSeq' = 0
    /\ lastDrawKind' = "none"
    /\ UNCHANGED <<drawQueued, drawQueuedGen, workClaims, partial>>

\* Terminal stuttering step so final-generation disposal is not reported as deadlock
TerminalDone ==
    /\ disposed
    /\ generation = MaxGenerations
    /\ framesInFlight = 0
    /\ ~drawQueued
    /\ UNCHANGED vars

Next ==
    \/ ScheduleAction
    \/ Invalidate
    \/ DrawBeforePaint
    \/ RunMicrotaskDraw
    \/ RunRafDraw
    \/ GpuComplete
    \/ AcquireClaim
    \/ ReleaseClaim
    \/ TogglePartial
    \/ DisposeRenderer
    \/ RemountRenderer
    \/ TerminalDone

Fairness ==
    /\ WF_vars(RunMicrotaskDraw)
    /\ WF_vars(RunRafDraw)
    /\ WF_vars(GpuComplete)

Spec == Init /\ [][Next]_vars /\ Fairness

\* Safety invariants
BeforePaintBound == framesInFlight <= MaxFramesInFlight + 1
OrdinaryNeverExceedsMax ==
    lastDrawKind = "ordinary" => framesInFlight <= MaxFramesInFlight
DisposedNeverScheduled ==
    disposed => (~scheduled /\ ~rafPending /\ ~gpuWaitPending)

\* Liveness: every active invalidation eventually renders if the renderer stays alive
EventuallyServesInvalidation ==
    []((~disposed /\ lastRenderedSeq < invalidationSeq) => <> (disposed \/ lastRenderedSeq = invalidationSeq))

\* Quiescence: with no active claims, no partial frame, and no pending invalidation, scheduling drains
EventuallyQuiescentWhenIdle ==
    []((~disposed /\ workClaims = 0 /\ ~partial /\ lastRenderedSeq = invalidationSeq)
        => <> (disposed \/ workClaims > 0 \/ partial \/ lastRenderedSeq < invalidationSeq \/ (~scheduled /\ ~rafPending /\ ~gpuWaitPending)))

=============================================================================
