// The wordmark's guest faces — six Google Fonts loaded once per session.

// The six guest faces load only when a wordmark mounts, and stay for
// the session — the bench's own <head> payload (index.html) is
// deliberate and this sketch should not tax every other scene's boot.
const FONT_LINK_ID = 'logo-playground-fonts'
const FONT_URL =
  'https://fonts.googleapis.com/css2?family=Caveat:wght@400..700&family=DynaPuff:wght@400..700&family=Fraunces:opsz,wght@9..144,300..900&family=Pixelify+Sans:wght@400..700&family=Shrikhand&family=Silkscreen:wght@400;700&display=swap'

export function ensureLogoFonts() {
  if (document.getElementById(FONT_LINK_ID)) return
  const link = document.createElement('link')
  link.id = FONT_LINK_ID
  link.rel = 'stylesheet'
  link.href = FONT_URL
  document.head.appendChild(link)
}
