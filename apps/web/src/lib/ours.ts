const KEY = 'halley-ours'

/** Opened once with `?ours=yes`, this browser belongs to us. Its rounds then count as our own tests, never as a visitor's. */
export function noteOurs(search: string) {
  const said = new URLSearchParams(search).get('ours')
  try {
    if (said === 'yes') localStorage.setItem(KEY, 'yes')
    if (said === 'no') localStorage.removeItem(KEY)
  } catch {} // private windows
}
export function isOurBrowser() {
  try {
    return localStorage.getItem(KEY) === 'yes'
  } catch {
    return false
  }
}
