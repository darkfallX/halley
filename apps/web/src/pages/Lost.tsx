import { Link } from 'react-router'
import { Ring } from '../parts/Ring.tsx'

export default function Lost() {
  return (
    <main className="page">
      <section className="top">
        <Ring at="lost">
          <h1>Nothing orbits here.</h1>
          <p>That page does not exist. The dollar is somewhere else.</p>
          <Link className="b" to="/fly">
            Find the dollar
          </Link>
        </Ring>
      </section>
    </main>
  )
}
