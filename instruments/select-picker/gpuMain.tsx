// The /gpu page of the select-picker probe.
import { createRoot } from 'react-dom/client'
import { Surface, SurfaceCanvas } from '@petepetrash/munari/gpu'
import { CARD, CardContent, CardSlot, VIEW, bend, bent, cards, notePresentation, slides } from './selectCard'

const root = document.getElementById('root')
if (!root) throw new Error('select-picker: the page has no #root')
createRoot(root).render(
  <SurfaceCanvas softwareRendering="allow" frameloop={slides ? 'always' : 'demand'} style={{ position: 'relative', ...VIEW }}>
    {cards.map(place => (
      <CardSlot key={place.name} place={place}>
        <Surface
          size={[CARD.width, CARD.height]}
          segments={bent ? [1, 24] : [1, 1]}
          renderOrder={place.name === 'front' ? 1 : 0}
          onFrame={bent ? frame => frame.deform(bend) : undefined}
          onPresentationChange={presentation => notePresentation(place.name, presentation)}
        >
          <CardContent name={place.name} />
        </Surface>
      </CardSlot>
    ))}
  </SurfaceCanvas>,
)
