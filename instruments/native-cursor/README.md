# native-cursor

Local probe: whether Chrome applies the CSS `cursor` of content the native
pointer route lifted (decisions.md #39). `npm run probe:native-cursor`;
`FAULT=1` forces the button's cursor to `default` and must fail. It counts
Chrome's `SetCursor` messages in a trace, so it reads the applied cursor
without a headed window. It runs on a three.js page and a `/gpu` page that set no route, so it
also checks that each binding's default lifts the content. Each page then loads
a covered layout, a stacking context below a canvas that takes pointer events,
where the route must relay and a click must still reach the button. The opening comment in
[run.mjs](run.mjs) explains the method.
