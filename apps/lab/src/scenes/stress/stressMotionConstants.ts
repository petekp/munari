// Stress motion constants — the ids, windows and thresholds the motion checks share.
//
// Owns every tuned number of the motion section; each carries its reason beside it.


export const ROOT_ID = 'stress-motion'
export const GPU_ID = 'stress-motion-gpu'
// Cards per pressure step: 2 at pressure 1 (one driven, one moved), 16 at the cap.
export const CARDS_PER_PRESSURE = 2
// Reversals of every card's request, each made while the first card's ramp is between these.
export const REVERSALS = 3
export const REVERSE_UP_AT = 0.4
export const REVERSE_DOWN_AT = 0.6
// Frames a stopped driver is watched for: more than a ramp's step count at 60 Hz, so a driver that kept moving would show.
export const HOLD_FRAMES = 12
// A held ramp may differ from itself by float error only.
export const HELD_EPSILON = 1e-9
export const END_EPSILON = 1e-9
export const READY_LIMIT_MS = 10_000
export const SETTLE_LIMIT_MS = 5_000
export const RAMP_LIMIT_MS = 3_000

// The clock's windows, short so a section holds under 8 s. They are inputs to
// the clock, not claims about how long a real page's clock rests (default 5000, 1000, 300).
export const REST_AFTER_MS = 250
export const FADE_OUT_MS = 150
export const FADE_IN_MS = 100
export const ACTIVE_FOR_MS = REST_AFTER_MS + FADE_OUT_MS
// One animation frame of slack on a read that runs on the frame loop (a 60 Hz frame is 17 ms; the gate has shown gaps of 83 ms).
export const FRAME_SLACK_MS = 100
// A window of wakes long enough to pass the fade-in and into the steady rate.
export const WAKE_WINDOW_MS = 300
// Margin after a clock rests for the canvas to draw its final frame and go quiet.
export const QUIET_MARGIN_MS = 150
export const QUIET_WINDOW_MS = 250
// Fraction of animation frames that must draw while the clock is active: every frame, less slack for a frame the browser skipped.
export const DRAWN_FRAME_SHARE = 0.9
// Carried time never runs faster than real time. A wake inside a frame sets it to the wake's time, later than the frame's timestamp, so a
// step may last from the previous frame's timestamp to the moment of its own write. A longer one, by more than rounding, is a jump.
export const CARRIED_LEAD_MS = 1
// The first canvas frame after idle steps at most this long (decisions.md #114): 1/30 s.
export const IDLE_FIRST_STEP_S = 1 / 30
// No canvas frame steps longer than this (#114): 100 ms.
export const LONGEST_STEP_S = 0.1
export const FRAME_STEP_FRAMES = 20
