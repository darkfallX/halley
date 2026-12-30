/** Short names for the lists. The server's own words are longer, and stay on each one's own page. */
type Label = [title: string, about: string]

export const TRIALS: Record<string, Label> = {
  'real-swap': ['The real loss of 24 December', "Soroswap's own code, the same amounts"],
  'small-versus-large': ['One dollar, then ten thousand', 'The pool is too small'],
  'poor-execution': ['A pool pays less than it said', '10% short'],
  'bad-prices': ['The prices disagree', 'One goes silent, then comes back 5% higher'],
  'shrinking-pool': ['The pool drains before the trade', '90% gone after signing'],
  'locked-savings': ['Savings that stay locked', 'Withdrawals are closed'],
  'slow-bridge': ['Money stuck between networks', 'The bridge stops approving'],
  'lost-answer': ['Paid, but no answer', 'The shop goes silent'],
  'revoked-agent': ['An agent loses its permission', 'After it signed a trade'],
  'lost-connection': ['Halley loses its connection', 'Every provider goes silent'],
  'killed-worker': ['Halley is killed mid-payment', 'Twice'],
  'everything-at-once': ['Three things at once', 'A late price, a drained pool, no connection'],
  'worried-treasury': ['A treasury that listens to Halley', 'The dollar gets stuck'],
}

export const TRIPS: Record<string, string> = {
  R02: "Through Stellar's own exchange, and back.",
  R03: 'Three places quote. The guard checks the best pool.',
  R04: "Lent to Blend's test pool, and taken back.",
  R05: 'To Arc and back, through Circle.',
  R06: 'A program pays for a report, then tries to cheat.',
  R07: 'Everyone sees the payment. Nobody sees the amount.',
  R08: 'One shop, one hour, one limit.',
  R09: 'Who can hold it, and who cannot.',
}
