import { Link } from 'react-router'

export const Foot = () => (
  <footer>
    <nav aria-label="More">
      <Link to="/fly">Follow the dollar</Link>
      <Link to="/incidents">What went wrong before</Link>
      <Link to="/build">For builders and judges</Link>
    </nav>
    <p>
      Test money only. Halley never sends a real dollar. The apps are their makers' own test versions, and the pools you can break are ours.
      When a test app gave back more than one dollar, only one flew on.
    </p>
  </footer>
)
