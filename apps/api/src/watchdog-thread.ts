import { writeSync } from 'node:fs'
import { Session } from 'node:inspector'
import { parentPort, workerData } from 'node:worker_threads'
import { Patience, type Sign, type ThreadData } from './watchdog.ts'

const { longest, each } = workerData as ThreadData
const patience = new Patience(longest, each, Date.now())
let sign: Sign | null = null
parentPort!.on('message', (said: Sign) => (sign = said))

const timer = setInterval(() => {
  const why = patience.look(Date.now(), sign)
  if (!why) return
  clearInterval(timer)
  // Straight to the log. Anything that goes through a stuck program never arrives.
  writeSync(2, `watchdog: ${why}\n`)
  parentPort!.postMessage(why)
  setTimeout(interrupt, 5_000)
  setTimeout(() => process.kill(process.pid, 'SIGKILL'), 10_000)
}, each)

/**
 * The program did not listen, so it is stuck. In a container it is process number 1, and Linux lets nothing inside kill that one.
 * This breaks into whatever it is doing, and makes it end itself.
 */
function interrupt() {
  const session = new Session()
  session.connectToMainThread()
  session.post('Runtime.evaluate', { expression: 'process.exit(1)' })
}
