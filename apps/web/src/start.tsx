import { StrictMode } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router'
import { App } from './App.tsx'
import { keepMoving } from './lib/motion.ts'
import { noteOurs } from './lib/ours.ts'
import { goOnFrom } from './parts/Ring.tsx'

noteOurs(location.search)

const root = document.getElementById('root')!
const moveOn = keepMoving(document.querySelector('.first'))
goOnFrom(document.querySelector('.first .turn'))
flushSync(() =>
  createRoot(root).render(
    <StrictMode>
      <BrowserRouter>
        <App />
      </BrowserRouter>
    </StrictMode>,
  ),
)
moveOn(root)
