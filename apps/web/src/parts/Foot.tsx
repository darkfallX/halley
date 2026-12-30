import { Link } from 'react-router'

export const Foot = () => (
  <footer>
    <nav aria-label="More">
      <Link to="/fly">Follow the dollar</Link>
      <Link to="/incidents">What went wrong before</Link>
      <Link to="/swaps">Real swaps</Link>
      <Link to="/build">For builders and judges</Link>
    </nav>
    <p>Test money only. The pools you can break are ours.</p>
  </footer>
)
