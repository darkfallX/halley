import { type ReactNode, Suspense, lazy, useEffect } from 'react'
import { Route, Routes, useLocation } from 'react-router'
import { StatusContext, halley, useLoad } from './lib/api.ts'
import { Story } from './pages/Story.tsx'
import { Bar } from './parts/Bar.tsx'
import { Foot } from './parts/Foot.tsx'
import { Waiting } from './parts/States.tsx'
import { Sky } from './sky/Sky.tsx'

const Lost = lazy(() => import('./pages/Lost.tsx'))

/** Starts each page at the top, and tells the browser what it is called. */
function Page({ name, children }: { name: string | null; children: ReactNode }) {
  const { pathname } = useLocation()
  useEffect(() => {
    if (!location.hash) scrollTo({ top: 0, behavior: 'instant' })
    document.title = name ? `${name} · Halley` : 'Halley: one dollar, in permanent orbit around Stellar'
  }, [pathname, name])
  return children
}

export function App() {
  const status = useLoad(halley.status, 5_000)
  return (
    <StatusContext value={status}>
      <a className="skip" href="#content">Skip to the words</a>
      <Sky />
      <Bar />
      <div id="content">
        <Suspense fallback={<Waiting>Opening the page</Waiting>}>
          <Routes>
            <Route path="/" element={<Page name={null}><Story /></Page>} />
            <Route path="*" element={<Page name="Not found"><Lost /></Page>} />
          </Routes>
        </Suspense>
      </div>
      <Foot />
    </StatusContext>
  )
}
