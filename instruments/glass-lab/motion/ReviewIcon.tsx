// Playback controls — shared symbols for transport and inspection.
const diagram = {
  next: 'M6 5 15 12 6 19Z M18 5V19',
  prev: 'M18 5 9 12 18 19Z M6 5V19',
  play: 'M7 4.6 19 12 7 19.4Z',
  pause: 'M6.5 5H10V19H6.5Z M14 5H17.5V19H14Z',
  replay: 'M4 11A8 8 0 1 1 6 17 M4 4v7h7',
  touch: 'M10 10V4a2 2 0 0 1 4 0v6l4 .7c2 .5 3.4 1.6 3 4.2l-1.5 6.2H9L3 14a2 2 0 0 1 3-2.5L10 15z',
  detail: 'M21 12a9 9 0 1 0-18 0 9 9 0 1 0 18 0ZM12 11v5.5M12 7.5v.2',
  zoom: 'M17.5 10a7.5 7.5 0 1 1-15 0 7.5 7.5 0 1 1 15 0z M15.5 15.5 21 21 M7 10h6 M10 7v6',
  back: 'M19 12H5m6-6-6 6 6 6',
  forward: 'M5 12h14m-6-6 6 6-6 6',
  close: 'M5 5 19 19M5 19 19 5',
  path: 'M3 12h18 M12 3v18 M19 12a7 7 0 1 0-14 0 7 7 0 1 0 14 0Z',
}
export function Icon({ name, size = 18 }: { name: keyof typeof diagram; size?: number }) {
  const fill = ['play', 'pause', 'prev', 'next'].includes(name)
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      stroke="currentColor"
      strokeWidth={fill ? 1.45 : 1.65}
      fill={fill ? 'currentColor' : 'none'}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={diagram[name]} />
    </svg>
  )
}
