/** Loaded before a server in a drill. While the file CUT names exists, that server cannot reach the internet. Nobody else notices. */
import { existsSync } from 'node:fs'

const [ask, sign] = [globalThis.fetch, process.env.CUT!]
globalThis.fetch = async (input, init) => {
  const { hostname } = new URL(input instanceof Request ? input.url : String(input))
  const dead = () => hostname !== '127.0.0.1' && existsSync(sign)
  const gone = () => new TypeError('fetch failed', { cause: Object.assign(new Error('the drill cut the line'), { code: 'ECONNRESET' }) })
  if (dead()) throw gone()
  const answer = await ask(input, init)
  // The question got through and the answer did not. That is the harder half of losing touch.
  if (dead()) throw gone()
  return answer
}
