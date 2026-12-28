// Settings glyphs — the tile, search and navigation icons share a 24 px grid.

import type { Setting } from './quickSettingsModel'

const paths = {
  search: 'M17.4 17.4 22 22 M19 10.5a8.5 8.5 0 1 1-17 0 8.5 8.5 0 0 1 17 0Z',
  close: 'm6 6 12 12 M6 18 18 6',
  back: 'm15 6-6 6 6 6',
  reset: 'M3 11a9 9 0 1 1 2.5 7 M3 4v7h7',
  pin: 'm14.5 3 6.5 6.5-2.4.6-4.1 4.2.3 3.4-8.5-8.5 3.4.3 4.2-4.1z M10.5 13.5 4 20',
  pull: 'M12 4v15m-5.5-5.5L12 19l5.5-5.5',
  volume: 'M3 9h4l5-4v14l-5-4H3z',
  silent: 'M3 9h4l5-4v14l-5-4H3z M16 10l5 5m0-5-5 5',
  alerts: 'M10 4a2 2 0 0 1 4 0q4 1 4 8l2 5H4l2-5q0-7 4-8ZM10 20q2 3 4 0',
  balance: 'M3 14v-2a9 9 0 1 1 18 0v2M3 14q0-3 3-3h1v9H6q-3 0-3-3ZM21 14q0-3-3-3h-1v9h1q3 0 3-3Z',
  brightness: 'M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0Z',
  warmth: 'M2 17h20 M5 20h14 M6.5 14a5.5 5.5 0 0 1 11 0 M12 3v2m9 0-2.6 2.5M3 5l2.5 2.5M2 12h1m18 0h1',
  blur: 'M12 3c2 2.5 7 8 7 12a7 7 0 0 1-14 0c0-4 5-9.5 7-12ZM9 15q.1 2.5 3 3',
  contrast: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0Z',
  focus: 'M11 3a9 9 0 1 0 10 10A8 8 0 0 1 11 3Z',
  duration: 'M20 13.5a8 8 0 1 1-16 0 8 8 0 1 1 16 0Z M12 9v4.5l3 1.5 M10 2h4m4 5 2-2',
  dim: 'M3 7a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v10H3zM9 20h6 M12 17v2',
  quiet: 'M4 17h16l-2-5q0-5-2.5-6.5M6 12q0-4 1-5M10 20q2 3 4 0 M3 3l18 18',
  wallpaper: 'M3 7q0-3 3-3h12q3 0 3 3v10q0 3-3 3H6q-3 0-3-3z M3 16l6-6 7 8m-3-4 3-3 5 5 M15 8h.1',
  tint: 'M21 12a9 9 0 1 0-9 9q2 0 2-2c0-1.8-2-4 1-4h3q3 0 3-3ZM7 11h.1M11 7h.1M16 9h.1M8 16h.1',
  solid: 'M4 6q0-2 2-2h8q2 0 2 2v8q0 2-2 2H6q-2 0-2-2z M9 19q0 2 2 2h8q2 0 2-2v-8q0-2-2-2',
  play: 'M7 4.8q0-1.6 1.4-.8l11 7.1q1.2.9 0 1.8L8.4 20q-1.4.8-1.4-.8Z',
  pause: 'M7 5h3v14H7zm7 0h3v14h-3z',
  check: 'm5 12 4.5 4.5 9-10',
  next: 'm9 6 6 6-6 6',
}

export function Icon({ name, level = 0 }: { name: keyof typeof paths | Setting; level?: number }) {
  const symbol = name === 'theme' ? 'contrast' : name === 'mute' ? 'silent' : name
  const filled = symbol === 'play' || symbol === 'pause' || symbol === 'focus'
  return <svg viewBox="0 0 24 24" fill={filled ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.75"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d={paths[symbol]} />
    {symbol === 'volume' && <>
      <path d="M15.5 9q3 3 0 6" opacity={Math.min(1, level / 30)} />
      <path d="M18.5 5.5q6 6.5 0 13" opacity={Math.max(0, (level - 30) / 52)} />
    </>}
    {symbol === 'brightness' && <g transform={`rotate(${level * .75} 12 12)`}>
      {Array.from({ length: 8 }, (_, i) => <path d={`M12 4.25V${3.2 - level * .021}`} key={i} transform={`rotate(${i * 45} 12 12)`} />)}
    </g>}
    {symbol === 'contrast' && <path d="M12 3a9 9 0 0 0 0 18Z" fill="currentColor" />}
  </svg>
}
