import { type ComponentType, type ReactNode, Suspense, lazy, useEffect, useState } from 'react'
import { Route, Routes, useLocation } from 'react-router'
import { StatusContext, halley, useLoad } from './lib/api.ts'
import { startAt } from './lib/arrive.ts'
import { glide } from './lib/motion.ts'
import { sheetOf } from './lib/sheets.ts'
import { Home } from './pages/Home.tsx'
import { Bar } from './parts/Bar.tsx'
import { Foot } from './parts/Foot.tsx'
import { Waiting } from './parts/States.tsx'
import { HEADLINE } from './words.ts'

/** Each page comes when somebody first asks for it. */
const page = (load: () => Promise<{ default: ComponentType }>) => Object.assign(lazy(load), { load })
const Fly = page(() => import('./pages/Fly.tsx'))
const Size = page(() => import('./pages/Size.tsx'))
const Plan = page(() => import('./pages/Plan.tsx'))
const Break = page(() => import('./pages/Break.tsx'))
const Round = page(() => import('./pages/Round.tsx'))
const Receipt = page(() => import('./pages/Receipt.tsx'))
const Incidents = page(() => import('./pages/Incidents.tsx'))
const Swaps = page(() => import('./pages/Swaps.tsx'))
const Account = page(() => import('./pages/Account.tsx'))
const Fix = page(() => import('./pages/Fix.tsx'))
const Addon = page(() => import('./pages/Addon.tsx'))
const Build = page(() => import('./pages/Build.tsx'))
const Lost = page(() => import('./pages/Lost.tsx'))
const PAGES: Record<string, { load: () => Promise<unknown> }> = {
  fly: Fly,
  size: Size,
  plan: Plan,
  break: Break,
  round: Round,
  receipt: Receipt,
  incidents: Incidents,
  swaps: Swaps,
  account: Account,
  fix: Fix,
  addon: Addon,
  build: Build,
}

/** Where most people go next. It is here before they press. */
const NEXT = [Fix, Addon, Break, Swaps, Account, Round, Fly, Size]
function useNext() {
  useEffect(() => {
    const soon = setTimeout(async () => {
      // One after the other, so that nothing on the page has to wait for it. If one cannot be fetched now, it comes when it is asked for.
      for (const { load } of NEXT) await load().catch(() => {})
    }, 2_500)
    return () => clearTimeout(soon)
  }, [])
}

/** The address that the page shows. It follows the browser's once the next page is here, and the old one glides into it. */
function useGlide() {
  const wanted = useLocation()
  const [shown, setShown] = useState(wanted)
  useEffect(() => {
    if (wanted === shown) return
    if (wanted.pathname === shown.pathname) return setShown(wanted)
    let gone = false
    const next = PAGES[wanted.pathname.split('/')[1]!]?.load() ?? Promise.resolve()
    // If it cannot be fetched, the page itself says so.
    void next
      .catch(() => {})
      .then(() => {
        if (gone) return
        document.documentElement.dataset.moved = 'yes'
        glide(() => setShown(wanted))
      })
    return () => {
      gone = true
    }
  }, [wanted])
  return shown
}

/** What the browser calls the front page. */
export const TITLE = `Halley: ${HEADLINE.replace(/\.$/, '')}`

let lastPlace: string | null = null

/** Starts each page at the top, and tells the browser what it is called. */
function Page({ name, children }: { name: string | null; children: ReactNode }) {
  const { pathname, hash } = useLocation()
  useEffect(() => {
    const [arrival] = performance.getEntriesByType('navigation') as PerformanceNavigationTiming[]
    const cameFar = lastPlace !== null && lastPlace !== pathname.split('/')[1]
    const start = startAt(lastPlace, hash, scrollY, arrival?.type)
    if (start === 'top') scrollTo({ top: 0, behavior: 'instant' })
    // The browser may be gliding there already. An instant jump would add to that, and this one takes its place.
    // From another page there is nothing to glide past.
    if (start === 'scene') document.getElementById(hash.slice(1))?.scrollIntoView(cameFar ? { behavior: 'instant' } : undefined)
    document.title = name ? `${name} · Halley` : TITLE
  }, [pathname, hash, name])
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
  const shown = useGlide()
  useNext()
  const isHome = shown.pathname === '/'
  const sheet = sheetOf(shown.pathname)
  return (
    <StatusContext value={status}>
      <a className="skip" href="#content">
        Skip to the words
      </a>
      <Bar here={sheet?.id} />
      <div id="content" className={sheet && `on-${sheet.ground}`}>
        <Suspense fallback={<Waiting>Opening the page</Waiting>}>
          <Routes location={shown}>
            <Route
              path="/"
              element={
                <Page name={null}>
                  <Home />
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
              path="/fix"
              element={
                <Page name="Fix a payment">
                  <Fix />
                </Page>
              }
            />
            <Route
              path="/addon"
              element={
                <Page name="The add-on">
                  <Addon />
                </Page>
              }
            />
            <Route
              path="/swaps"
              element={
                <Page name="Real swaps">
                  <Swaps />
                </Page>
              }
            />
            <Route
              path="/account/:who?"
              element={
                <Page name="Check your account">
                  <Account />
                </Page>
              }
            />
            <Route
              path="/size"
              element={
                <Page name="Can I send this now?">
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
                <Page name="For builders and judges">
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
      {!isHome && <Foot />}
    </StatusContext>
  )
}
