import { StrictMode } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router'
import { App } from './App.tsx'
import { keepMoving, partAt, pathOf } from './lib/motion.ts'
import { noteOurs } from './lib/ours.ts'

noteOurs(location.search)

const root = document.getElementById('root')!
const first = document.querySelector('.first')
const moveOn = keepMoving(first)
const tapped = [...(first?.querySelectorAll('[data-tapped]') ?? [])].at(-1)
const pressed = tapped && pathOf(tapped, first!)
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
if (pressed) (partAt(pressed, root) as HTMLElement | undefined)?.click()
