import { Link } from 'react-router'
import { useSky } from '../sky/Sky.tsx'

export default function Lost() {
  useSky({ route: 'night' })
  return (
    <main className="page">
      <div className="lead">
        <div>
          <h1>Nothing orbits here.</h1>
          <p>That page does not exist. The dollar is somewhere else.</p>
          <div className="go">
            <Link className="b" to="/fly">
              Find the dollar
            </Link>
          </div>
        </div>
      </div>
    </main>
  )
}
