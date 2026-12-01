# Screencast recording

`node instruments/screencastRecordingCheck.mjs` checks the shared measurement
module used by the pose and restore gates. It runs ordinary DOM in real Chrome,
with PNG and JPEG images whose colors, identities, and page-frame numbers are
known independently of the decoder.

The recorder owns one page clock and a fresh DevTools session for each recording.
Stop drains acknowledgements, removes its listener, and detaches that session.
Scoring decodes the reference once and keeps scorer state in Chrome across
batches of at most eight images. Original image indices remain stable for saved
artifacts. Gates own their scene metrics, observation intervals, and retry limits.

`stop()` ends a recording at a time, with `{ through, timeoutMs }`, or at a page
frame, with `{ throughPageFrame, timeoutMs }`. With a page frame, the recorder
decodes the newest delivered image every 25 ms and stops once one shows that
frame or a later one. `collectionEnd` names its `endpoint`, `time` or
`pageFrame`. Hosted image timestamps ran 80+ ms ahead of their frames
(2026-12-01), so an endpoint that must include a page event names that event's
frame.

Each clock on a page numbers its frames above every number an earlier clock
wrote, and reads any lower number as unreadable. A recording's first image can
still show the previous recording's strip, and this keeps its number from naming
a frame of the new clock.

A recording starts at its first image that shows its own clock. Chrome can
deliver images composited before the start call; on hosted runners about 3 in 4
recordings began with one, 7 to 47 ms after start returned. At stop the recorder
drops every image before the first one that reads a frame of its clock, and
reports the count as `diagnostics.leftoverImages`. Original indices of the
retained images do not change. A recording that never shows its clock keeps all
its images, and its gate fails. An unreadable image after the first readable one
is kept, and the coverage laws refuse it.

A collection-tail timeout returns partial images and diagnostics. Acceptance
still depends on the gate's required interval. Known case failures and instrument
errors remain terminal; a tail timeout cannot erase them or invalidate an already
complete interval. Cleanup failures retain the primary cause and are terminal.

The check queries actual listeners and remote object IDs while the page remains
alive. It covers ordinary and exceptional handle release, real release rejection,
clock disposal and construction rollback, repeated recordings, and protocol
interruption. It observes late delivery separately: a run with no late images
leaves that path unverified. These checks establish measurement behavior, not
Genie's scene pixels or hosted reliability. Existing CI membership is unchanged.
