# flight-airborne-cost

What a Flight frame costs the main thread with one card in the air and with
four. Run `npm run probe:flight-airborne-cost`. Each trial loads the page and
crumples one card or four; trials run in ABBA pairs after a warm-up pair. It
reports, per count, the mean frame-callback time over frames that show every
card in the air, the longest such frame, and the crumple's whole main-thread
time per rendered frame, each with a 95% t-interval, and the paired cost of
three added cards. It is a diagnostic with no pass threshold; it fails only
when a trial saw too few frames with every card in the air. It leaves out GPU
and compositor time, display pacing, pointer-driven flights and a lift's first
frame, and runs the dev build in one browser launch; the preamble says which
way each limit moves the result.
