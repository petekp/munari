import { hydrateRoot } from 'react-dom/client'
import '@petepetrash/munari/style.css'
import { App } from './touchFixture'

const hydrate = () => {
  const cards = document.getElementById('cards')
  if (!cards) throw new Error('Missing mobile probe mount')
  hydrateRoot(cards, <App visibleMedia={cards.dataset.visibleMedia === 'true'} nativeLazy={cards.dataset.nativeLazy === 'true'} />, {
    onRecoverableError: error => { throw error },
  })
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', hydrate, { once: true })
else hydrate()
