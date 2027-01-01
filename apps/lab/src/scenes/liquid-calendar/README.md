# Liquid calendar

A day of meeting rooms. Every meeting is a piece of glass over a quiet ground. Open it with `?scene=liquid-calendar`.

## What a hand does

- Drag a meeting to move it. Drag an edge or a corner to stretch it. Put two fingers on one meeting to hold an edge with each.
- Hold one meeting in each hand to move both.
- Press an empty hour. A drop swells into a new meeting, and the finger already holds it. A tap makes one too.
- Start beside a meeting and swipe across it to cut it in two.
- Push an edge well past the shortest length, and the meeting pops. A drop stays where the meeting was. Press the drop and the meeting swells out again.
- Two meetings that start at the same hour in rooms side by side flow together. Pull one away and they part.
- A meeting that reaches another one pushes it. The pushed one comes back when there is room again.

Each of these has a key. Arrows move a meeting, and Shift with an arrow stretches it. Enter cuts it in half and Delete pops it. Escape calls off a press that is still held. Enter on a drop brings its meeting back. Enter on the ground makes a meeting in the first free hour.

## How presses are told apart

- A press that starts on a meeting holds it. So a throw can't cut.
- A press that starts on the ground waits 200 ms. If it stays within 8 px, or is lifted, it makes a meeting. If it first moves sideways, it cuts.
- If it first moves up or down, the browser scrolls. Two fingers on the ground zoom. `touch-action: pan-y pinch-zoom` leaves both to the browser.
- On the home page, a finger on a meeting waits in the same way. It holds the meeting once it stays or runs sideways, and a swipe up or down scrolls the page.
- A meeting pops 44 px past its shortest length, which is about a fingertip. It swells again when the finger comes back within 24 px, and only a release decides.

## When the window changes

Meetings have their places in rooms and hours, and the view turns those into px. A new size changes only the view. A page narrower than 720 px shows four rooms, and the meetings of the other four wait. A held meeting is put down where it is. A page too low for the day scrolls, and the names of the rooms stay at its top.

## How it is built

- `liquidCalendarScene.ts` holds the plan and moves everything once a frame.
- `liquidCalendarHands.ts` reads the fingers, and `liquidCalendarSwipe.ts` finds what a swipe cuts.
- `liquidCalendarLaw.ts` says where every meeting lies while others are held. `liquidCalendarPlaces.ts` says where a new one goes.
- `liquidCalendarNeighbors.ts` joins pieces and keeps them from running into each other.
- `liquidCalendarField.ts` draws all pieces in one draw.
- `liquidCalendarCover.ts` lays a real button with the name over each piece.
- `liquidCalendarLetters.ts` places the words on a piece. It moves them, and never wraps them again.
- `LiquidCalendarGround.tsx` is the background and the names of the rooms. `liquidCalendarPlants.ts` cuts its plants.
- `glassBlock.ts` in `behaviors/` moves one piece, `glassFeel.ts` holds the tuned numbers and `glassOptics.ts` bends and lights what is behind it.

## Without WebGPU

The same buttons work with no glass. Nothing moves in between: each meeting goes straight to where it belongs.

## Limits

- A pixel reads the four nearest pieces. Half-hour meetings packed side by side showed no edge in the glass.
- The plan holds 40 meetings and drops, with those in rooms a phone leaves out. Past that, a press on the ground does nothing.
- While a window is dragged wider, the ground under the glass can be one capture behind.
- The plan lasts as long as the page. A reload starts the day over.
