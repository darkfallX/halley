import { Link } from 'react-router'
import { Ring } from '../parts/Ring.tsx'

export default function Lost() {
  return (
    <main className="page">
      <section className="top">
        <Ring at="lost">
          <h1>Nothing orbits here</h1>
          <p>Page not found.</p>
          <Link className="b" to="/">
            Back home
          </Link>
        </Ring>
      </section>
    </main>
  )
}
