# placeholder-rebuild

Run `npm run probe:placeholder-rebuild` to measure, on the gallery at DPR 1,
the main-thread ms and sampled JavaScript KB per second that root page copies
cost while the page holds the cards and during crossings, and, on Cutaway,
while the scene holds a spec sheet that scrolls every frame. It asserts
nothing, and it does not count the DOM nodes a clone creates or the capture a
changed copy causes.
