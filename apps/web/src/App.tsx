import { type ReactNode, Suspense, lazy, useEffect } from 'react'
import { Route, Routes, useLocation } from 'react-router'
import { StatusContext, halley, useLoad } from './lib/api.ts'
import { startAt } from './lib/arrive.ts'
import { Story } from './pages/Story.tsx'
import { STORY } from './pages/story.ts'
import { Bar } from './parts/Bar.tsx'
import { Foot } from './parts/Foot.tsx'
import { Waiting } from './parts/States.tsx'
import { Sky } from './sky/Sky.tsx'

const Fly = lazy(() => import('./pages/Fly.tsx'))
const Size = lazy(() => import('./pages/Size.tsx'))
const Plan = lazy(() => import('./pages/Plan.tsx'))
const Break = lazy(() => import('./pages/Break.tsx'))
const Round = lazy(() => import('./pages/Round.tsx'))
const Receipt = lazy(() => import('./pages/Receipt.tsx'))
const Incidents = lazy(() => import('./pages/Incidents.tsx'))
const Build = lazy(() => import('./pages/Build.tsx'))
const Lost = lazy(() => import('./pages/Lost.tsx'))

/** What the browser calls the front page. */
export const TITLE = `Halley: ${STORY[0]!.title.replace(/\.$/, '')}`

let lastPlace: string | null = null

/** Starts each page at the top, and tells the browser what it is called. */
function Page({ name, children }: { name: string | null; children: ReactNode }) {
  const { pathname } = useLocation()
  useEffect(() => {
    const [arrival] = performance.getEntriesByType('navigation') as PerformanceNavigationTiming[]
    const start = startAt(lastPlace, location.hash, scrollY, arrival?.type)
    if (start === 'top') scrollTo({ top: 0, behavior: 'instant' })
    // The browser may be gliding there already. An instant jump would add to that, and this one takes its place.
    if (start === 'scene') document.getElementById(location.hash.slice(1))?.scrollIntoView()
    document.title = name ? `${name} · Halley` : TITLE
  }, [pathname, name])
  // Another kind of page is a new place: a screen reader hears its heading, and the keyboard starts there.
  useEffect(() => {
    const place = pathname.split('/')[1]!
    const isNew = lastPlace !== null && lastPlace !== place
    lastPlace = place
    const content = document.querySelector('#content')!
    let heading: HTMLElement | null = null
    const take = () => {
      heading = content.querySelector('h1')
      if (heading) heading.tabIndex = -1
      heading?.focus({ preventScroll: true })
    }
    // An answer often brings another heading with it. The keyboard goes along, until the visitor moves on.
    const watch = new MutationObserver(() => {
      const at = document.activeElement
      if (at !== (heading?.isConnected ? heading : document.body)) watch.disconnect()
      else if (at !== heading) take()
    })
    if (isNew) {
      take()
      watch.observe(content, { childList: true, subtree: true })
    }
    return () => watch.disconnect()
  }, [pathname])
  return children
}

export function App() {
  const status = useLoad(halley.status, 5_000)
  return (
    <StatusContext value={status}>
      <a className="skip" href="#content">
        Skip to the words
      </a>
      <Sky />
      <Bar />
      <div id="content">
        <Suspense fallback={<Waiting>Opening the page</Waiting>}>
          <Routes>
            <Route
              path="/"
              element={
                <Page name={null}>
                  <Story />
                </Page>
              }
            />
            <Route
              path="/fly/:id?"
              element={
                <Page name="Follow the dollar">
                  <Fly />
                </Page>
              }
            />
            <Route
              path="/size"
              element={
                <Page name="How much can go?">
                  <Size />
                </Page>
              }
            />
            <Route
              path="/plan/:id"
              element={
                <Page name="Your plan">
                  <Plan />
                </Page>
              }
            />
            <Route
              path="/break/:id?"
              element={
                <Page name="Break it">
                  <Break />
                </Page>
              }
            />
            <Route
              path="/round/:id"
              element={
                <Page name="Break it in secret">
                  <Round />
                </Page>
              }
            />
            <Route
              path="/receipt/:id"
              element={
                <Page name="The receipt">
                  <Receipt />
                </Page>
              }
            />
            <Route
              path="/incidents"
              element={
                <Page name="Incidents">
                  <Incidents />
                </Page>
              }
            />
            <Route
              path="/build"
              element={
                <Page name="Build with it">
                  <Build />
                </Page>
              }
            />
            <Route
              path="*"
              element={
                <Page name="Not found">
                  <Lost />
                </Page>
              }
            />
          </Routes>
        </Suspense>
      </div>
      <Foot />
    </StatusContext>
  )
}
