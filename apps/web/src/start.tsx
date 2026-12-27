import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router'
import { App } from './App.tsx'
import { noteOurs } from './lib/ours.ts'
import { goOnFrom } from './parts/Ring.tsx'

noteOurs(location.search)

// The page is there already and its words are still gliding in. The program waits for them, and then goes on from the same picture.
const arriving = document.getAnimations().filter(a => a.effect?.getTiming().iterations !== Infinity)
await Promise.race([Promise.allSettled(arriving.map(a => a.finished)), new Promise(done => setTimeout(done, document.hidden ? 0 : 1_200))])
goOnFrom(document.querySelector('.first .turn'))

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </StrictMode>,
)
