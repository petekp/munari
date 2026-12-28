// Quick settings — one catalog for the search index, the keyboard order and
// the controls shown in the results.

export const pictures = {
  tide: { name: 'Pacific', image: new URL('./tide.webp', import.meta.url).href, thumbnail: new URL('./tide-thumb.webp', import.meta.url).href },
  peak: { name: 'Highlands', image: new URL('./peak.webp', import.meta.url).href, thumbnail: new URL('./peak-thumb.webp', import.meta.url).href },
  coast: { name: 'Breakwater', image: new URL('./coast.webp', import.meta.url).href, thumbnail: new URL('./coast-thumb.webp', import.meta.url).href },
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
  wallpaper: 'tide', theme: 'Dark', tint: 'blue', solid: false,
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
  const group = catalog.find(item => item.section.toLowerCase().startsWith(term))
  if (group) return [...sections[group.section]]
  const words = term.split(/\s+/)
  const matches = catalog.filter(item => words.every(word => item.text.includes(word)))
  return matches.sort((a, b) => Number(b.label.startsWith(term)) - Number(a.label.startsWith(term)))
    .slice(0, shortcuts.length).map(item => item.id)
}

export function focusSeconds({ minutes, end, paused }: Preferences['focus'], now: number): number {
  return end === null ? paused ?? minutes * 60 : Math.max(0, Math.ceil((end - now) / 1000))
}

export function clock(seconds: number): string {
  const digits = (value: number) => String(value).padStart(2, '0')
  return `${digits(Math.floor(seconds / 60))}:${digits(seconds % 60)}`
}
