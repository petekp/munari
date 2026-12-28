// Quick settings — one catalog for the search index, the keyboard order and
// the controls each panel presents. A pin names the original setting.

export const pictures = {
  peak: { name: 'Highlands', image: new URL('./peak.webp', import.meta.url).href, thumbnail: new URL('./peak-thumb.webp', import.meta.url).href },
  sky: { name: 'Starlight', image: new URL('./sky.webp', import.meta.url).href, thumbnail: new URL('./sky-thumb.webp', import.meta.url).href },
  sand: { name: 'Monument Valley', image: new URL('./sand.webp', import.meta.url).href, thumbnail: new URL('./sand-thumb.webp', import.meta.url).href },
}

export const accents = {
  blue: '#68aaff', mint: '#4cd5ac', gold: '#ffbf54', rose: '#ff7690', violet: '#b89aff',
}

export interface Preferences {
  volume: number
  alerts: number
  balance: number
  mute: boolean
  brightness: number
  warmth: number
  blur: number
  contrast: boolean
  focus: { minutes: number; end: number | null; paused: number | null }
  dim: boolean
  quiet: boolean
  wallpaper: keyof typeof pictures
  theme: 'Light' | 'Dark'
  tint: keyof typeof accents
  solid: boolean
}

export const defaults: Preferences = {
  volume: 68, alerts: 32, balance: 50, mute: false,
  brightness: 82, warmth: 16, blur: 0, contrast: false,
  focus: { minutes: 25, end: null, paused: null }, dim: true, quiet: true,
  wallpaper: 'peak', theme: 'Dark', tint: 'blue', solid: false,
}

export const sections = {
  Sound: ['volume', 'alerts', 'balance', 'mute'],
  Display: ['warmth', 'brightness', 'blur', 'contrast'],
  Focus: ['duration', 'dim', 'focus', 'quiet'],
  Appearance: ['theme', 'tint', 'solid', 'wallpaper'],
} as const

export type Section = keyof typeof sections
export type Setting = (typeof sections)[Section][number]
export const shortcuts: Setting[] = ['volume', 'brightness', 'focus', 'wallpaper']

export const labels = {
  volume: 'Output volume', alerts: 'Alert volume', balance: 'Stereo balance', mute: 'Mute sounds',
  brightness: 'Brightness', warmth: 'Warmth', blur: 'Background blur', contrast: 'High contrast',
  focus: 'Focus timer', duration: 'Duration', dim: 'Dim wallpaper', quiet: 'Silence alerts',
  wallpaper: 'Wallpaper', theme: 'Appearance', tint: 'Accent color', solid: 'Reduce transparency',
} satisfies Record<Setting, string>

const terms = {
  volume: 'audio speaker loud', alerts: 'notifications chime', balance: 'audio left right headphones',
  brightness: 'light screen sun', warmth: 'night shift temperature', blur: 'wallpaper',
  focus: 'pomodoro countdown timer', duration: 'minutes', dim: 'darken screen', quiet: 'do not disturb notifications',
  mute: 'silent', contrast: 'readability', wallpaper: 'desktop photo background image', theme: 'light dark mode', tint: 'tint colour', solid: 'glass',
} satisfies Record<Setting, string>

function catalogSection<T extends Section>(section: T) {
  return sections[section].map(id => ({
    id, section,
    label: labels[id].toLowerCase(),
    text: `${section} ${labels[id]} ${terms[id]}`.toLowerCase(),
  }))
}

const catalog = [
  ...catalogSection('Sound'), ...catalogSection('Display'),
  ...catalogSection('Focus'), ...catalogSection('Appearance'),
]

export function groupFor(id: Setting): Section {
  const entry = catalog.find(item => item.id === id)
  if (!entry) throw new Error(`Missing settings group for ${id}`)
  return entry.section
}

export function resultsFor(query: string): Setting[] {
  const term = query.toLowerCase().trim()
  if (!term) return shortcuts
  const words = term.split(/\s+/)
  const matches = catalog.filter(item => words.every(word => item.text.includes(word)))
  return matches.sort((a, b) => Number(b.label.startsWith(term)) - Number(a.label.startsWith(term)))
    .slice(0, shortcuts.length).map(item => item.id)
}

// Keep every matching control under the hand. Fill the other positions
// with the remaining settings in their usual order.
export function panelRows(results: Setting[], section: Section | null): Setting[] {
  if (!section) return []
  const panel: readonly Setting[] = sections[section]
  const other = panel.filter(id => !results.includes(id))
  let next = 0
  return panel.map((_, i) => panel.includes(results[i]) ? results[i] : other[next++])
}

export function focusSeconds({ minutes, end, paused }: Preferences['focus'], now: number): number {
  return end === null ? paused ?? minutes * 60 : Math.max(0, Math.ceil((end - now) / 1000))
}

export function clock(seconds: number): string {
  const digits = (value: number) => String(value).padStart(2, '0')
  return `${digits(Math.floor(seconds / 60))}:${digits(seconds % 60)}`
}
