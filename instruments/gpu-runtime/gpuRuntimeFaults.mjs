// gate:gpu faults — each deliberate fault `sourcePatches.mjs` serves, with
// the cases it names and the failure each must show (decisions.md #124, #125,
// #126). A shared edit names every case it breaks, removal site cases included.

import { copyPlacementFaults } from './copyPlacementFaults.mjs'
import { copyReachFaults } from './copyReachFaults.mjs'
import { removalSitesFaults } from './removalSitesFaults.mjs'

export const faults = {
  'hold-undrawn': {
    about: 'an exclusive ElementSurface hides its element before any copy drew',
    cases: /^hold (land|detach|loss|transition|mixed-build) |^hold motion (native|snapdom) |^element (swap|unset) |^move content to move-b |^sampler (unmount|stop|land|draw-off|draw-on-pending) /,
    fails: /the form was hidden while the Surface presented .*, before the scene drew its copy|the form stayed held after landing|the form stayed held after the ElementSurface left it|the Surface showed nowhere in frames|Sampled's page (stayed held|was still held|was held while nothing drew it)/,
  },
  'hold-reachable': {
    about: 'the hold leaves the element visible and not inert, so a click at it reaches the element under the copy',
    cases: /^hold (land|detach|loss|transition|visible-child|focus-rebuild) /,
    fails: /a click where the held form stands reached it|of the form's pixels still show where the held form stands|the copy rebuilt during the hold reached the form's text/,
  },
  'restore-inexact': {
    about: "a release drops the author's aria-hidden instead of giving it back",
    cases: /^hold (land|detach|loss) /,
    fails: /the release did not give back the form's own state/,
  },
  'detach-keeps-hold': {
    about: 'an ElementSurface removed in the scene leaves its element hidden',
    cases: /^hold detach |^element (swap|unset) /,
    fails: /the form stayed held after the detach|the form stayed held after the ElementSurface left it/,
  },
  'loss-keeps-hold': {
    about: 'a lost renderer does not give the page back, so the element stays hidden',
    cases: /^hold loss |^first-copy /,
    fails: /the form stayed held after the loss|the renderer loss did not give the page back the form/,
  },
  'transition-shown': {
    about: "the hold waits out the element's visibility transition, so the page shows it under the copy",
    cases: /^hold transition /,
    fails: /the form still computed visibility visible once held/,
  },
  'release-transition-shown': {
    about: "the release waits out the element's visibility transition, so the released element stays hidden",
    cases: /^hold transition /,
    fails: /the released form still computed visibility hidden/,
  },
  'hold-transition-rebuilds': {
    about: "the hold's own visibility transitions count as content changes, so the copy rebuilds while nothing in the element changed",
    cases: /^hold transition /,
    fails: /copy rebuilt though the form did not change/,
  },
  'hold-opaque': {
    about: 'the hold hides the element by visibility alone, so a descendant styled visibility: visible shows where the element stands',
    cases: /^hold visible-child /,
    fails: /of the form's pixels still show where the held form stands/,
  },
  'focus-look-dropped': {
    about: 'a copy rebuilt during a hold reads the held content as blurred, so the focus ring the hold moved off is gone',
    cases: /^hold focus-rebuild /,
    fails: /the copy rebuilt during the hold differs from the focused copy/,
  },
  'hold-build-mixed': {
    about: 'a copy build running as the hold blurs the element reads its first slices focused and the rest blurred, and the scene shows that copy',
    cases: /^hold mixed-build /,
    fails: /the scene drew the first focus bar without the last/,
  },
  'hold-motion-running': {
    about: 'the hold leaves the motion in the element running, so the landing shows it where it ran on to, not where the copy showed it',
    cases: /^hold motion(-ends)? /,
    fails: /left the page's bar running|the held bar stood .* from where that frame drew it|the stop left the finite animation .*, not paused at the end the copy read/,
  },
  'hold-follow-ahead-only': {
    about: 'a held motion follows a drawn copy only forward in time, so a refreshed copy that read the stopped, older pose leaves the motion at the newer one the scene no longer shows',
    cases: /^hold motion (native|snapdom) /,
    fails: /landing \d put the bar .* from where the scene drew it/,
  },
  'hold-copies-renumbered': {
    about: "the copy history keeps the landed source's read numbers, which the next lift's source counts again from 1, so its hold finds no copy, or an older one, and leaves the motion running or stops it at the wrong pose",
    // The first-upload case passed under this fault on m2 at DPR 1 and 2
    // (2026-12-14), so it is not named.
    cases: /^hold motion (?!first-upload )/,
    fails: /left the page's bar running|landing \d put the bar .* from where the scene drew it/,
  },
  'hold-motion-unfollowed': {
    about: 'a copy read before the hold and uploaded during it leaves the stopped motion at the older copy\'s pose, so the landing stands behind what the scene drew',
    cases: /^hold motion /,
    fails: /landing \d put the bar .* from where the scene drew it|the held bar stood .* from where that frame drew it/,
  },
  'hold-follow-second-upload': {
    about: "a held motion follows a native paint only on its second upload, so a landing in the frame after the first upload's draw shows the motion one copy behind what the scene drew",
    cases: /^hold motion first-upload /,
    fails: /the held bar stood .* from where that frame drew it/,
  },
  'hold-release-plays': {
    about: 'the release calls play() on every held animation, which starts one the hold stopped at its end over from its start, and throws for a reversed one with no end',
    cases: /^hold motion-ends /,
    fails: /two frames after the release the finite animation was .*, not finished where the copy showed it/,
  },
  'copy-poses-running-only': {
    about: 'a copy records the poses of running animations only, so a copy read during the hold, before an upload moved the stopped motion to a newer copy, leaves the landing at the newer pose and not the older one the scene drew',
    cases: /^hold motion (native|snapdom) |^hold motion-ends native /,
    fails: /landing \d put the bar .* from where the scene drew it|the stop left the finite animation .*, not paused at the end the copy read/,
  },
  'idle-poll': {
    about: 'the copy follower checks the element on every frame instead of waiting for an observer, so a page at rest keeps waking',
    cases: /^idle /,
    fails: /the page at rest ran animation-frame callbacks/,
  },
  'resize-unfollowed': {
    about: "the copy follower stops observing the element's size, so a copy keeps the size it was built at",
    cases: /^resize /,
    fails: /the copy that followed the resize differs from a copy built at the grown size/,
  },
  'behind-unreported': {
    about: 'a page change the copy follows does not mark the copy on show as behind, so the status never says it lags',
    cases: /^lag /,
    fails: /copyBehind was never raised while the grid changed/,
  },
  'behind-kept': {
    about: 'a finished copy does not clear copyBehind, so the status says the copy lags after it caught up',
    cases: /^lag /,
    fails: /copyBehind stayed raised after the grid stopped changing/,
  },
  'behind-cleared-at-landing': {
    about: 'an ElementSurface clears copyBehind as a newer copy lands, before the scene draws it',
    cases: /^lag (native|snapdom) /,
    fails: /the scene still drew an older copy as copyBehind cleared/,
  },
  'behind-drops-copy': {
    about: 'an ElementSurface whose copy is behind goes back to the page instead of keeping the last copy in the scene',
    cases: /^lag (native|snapdom) @/,
    fails: /the copy left the scene while it was behind/,
  },
  'restored-writes-counted': {
    about: "the copy build and its follower count attribute writes that a batch restores as page changes, so the lift's React commit, which rewrites a field's name and type to the values they had, restarts the build in progress, which then reads the page the hold stopped",
    cases: /^hold motion first-upload native |^hold mixed-build /,
    fails: /the frame of the first upload drew the bar .* from where the hold stood it|a build started over between the focus and the hold, though only the focus changed the form/,
  },
  'hold-restarts-build': {
    about: "the hold's own writes on the element count as a page change, so a build in progress when the hold goes on starts over and reports the copy behind",
    cases: /^hold motion (native|snapdom|first-upload native) /,
    fails: /the frame of the first upload drew the bar .* from where the hold stood it|the lift's copy read the bar .* from the stopped pose during hold \d, too near/,
  },
  'follower-control-state-unread': {
    about: "the copy follower takes the form's controls as unchanged, so a controlled checkbox toggled from outside the form, which React commits by writing the input's name away and back, leaves the copy as it was",
    cases: /^checkbox (native|snapdom) /,
    fails: /no copy followed the checkbox toggled from outside the form/,
  },
  'follower-control-state-stale': {
    about: "the copy follower keeps comparing with the controls as they were at its start, so a controlled checkbox toggled and then toggled back, which React commits by writing the input's name away and back, matches that state and leaves the copy checked",
    cases: /^checkbox (native|snapdom) /,
    fails: /no copy followed the checkbox toggled back/,
  },
  'build-control-state-unread': {
    about: "the copy build takes the form's controls as unchanged, so a build that read a bar showing a checkbox goes on after the checkbox toggles, and its copy shows the bar unchecked beside a checked box",
    cases: /^checkbox mid-build /,
    fails: /the build that read the bar unchecked kept on after the checkbox toggled/,
  },
  'element-kept': {
    about: 'ElementSurface keeps one Surface across elements, so pointing it at another element after a draw leaves the old copy on the canvas while the page shows the old element',
    cases: /^element swap /,
    fails: /the canvas did not draw between the element change after a frame's draw and the next paint/,
  },
  'unregister-undrawn': {
    about: 'an unmounted Surface leaves the canvas only at its next frame, so the paint that gives the page its element back still draws the copy',
    cases: /^element (swap|unset) |^sampler unmount |^reveal release /,
    fails: /the canvas did not draw between the element change after a frame's draw and the next paint|Sampled's page stayed held as the task that removed its sampler ended|the canvas did not draw before the paint after the removal/,
  },
  'capture-behind-cleared-at-landing': {
    about: 'useElementCapture clears copyBehind as a newer copy lands, before a frame shows it',
    cases: /^lag capture /,
    fails: /the capture's frame was no newer as copyBehind cleared than as it rose/,
  },
  'capture-behind-unwired': {
    about: "useElementCapture does not pass the follower's copyBehind to its status",
    cases: /^lag capture /,
    fails: /copyBehind was never raised while the grid changed/,
  },
  ...copyPlacementFaults,
  ...copyReachFaults,
  ...removalSitesFaults,
  'behind-only-on-restart': {
    about: 'only a build the page restarts marks the copy on show as behind, so after one change the scene draws the old copy while the status says it is current',
    cases: /^lag (capture )?(native|snapdom) once /,
    fails: /copyBehind was never raised while the grid changed/,
  },
}
