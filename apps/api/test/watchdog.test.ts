import { spawn } from 'node:child_process'
import { expect, it } from 'vitest'
import { Patience, longestQuiet } from '../src/watchdog.ts'

const [SECOND, MINUTE, EACH] = [1_000, 60_000, 15_000]
/** Runs a pretend clock for some minutes. `says` is what the server says of itself at each moment. Gives when it was ended, and why. */
function clock(minutes: number, says: (at: number) => { lapsOver: number; onHold?: boolean; at?: number } | null, every = 5) {
  const patience = new Patience(longestQuiet(every), EACH, 0)
  for (let now = EACH; now <= minutes * MINUTE; now += EACH) {
    const said = says(now)
    const why = patience.look(now, said && { at: now, onHold: false, ...said })
    if (why) return { minute: now / MINUTE, why }
  }
  return null
}

it('ends a server whose laps have stopped coming to an end, after twenty minutes and not before', () => {
  expect(clock(24 * 60, now => ({ lapsOver: Math.floor(now / (5 * MINUTE)) }))).toBeNull()
  // The last lap ended after an hour.
  const hung = clock(24 * 60, now => ({ lapsOver: Math.min(12, Math.floor(now / (5 * MINUTE))) }))
  expect(hung).toEqual({ minute: 80, why: expect.stringMatching(/^No lap has ended for 20 minutes, although laps are due\. Ending it/) })
  // It has twenty minutes from the start as well.
  expect(clock(24 * 60, () => ({ lapsOver: 0 }))!.minute).toBeGreaterThanOrEqual(20)
})

it('waits longer when laps leave further apart', () => {
  expect(clock(24 * 60, now => ({ lapsOver: Math.floor(now / (60 * MINUTE)) }), 60)).toBeNull()
  expect(clock(24 * 60, () => ({ lapsOver: 0 }), 60)!.minute).toBeGreaterThanOrEqual(70)
})

it('sees that the program itself is stuck, because it says nothing new any more', () => {
  const stuck = clock(60, now => ({ lapsOver: 1, at: Math.min(now, 2 * MINUTE) }))
  expect(stuck!.why).toContain('the program itself is stuck')
  expect(clock(60, () => null)!.why).toContain('the program itself is stuck')
})

it('leaves a route that is on hold alone, and starts counting only once laps may leave again', () => {
  expect(clock(24 * 60, () => ({ lapsOver: 3, onHold: true }))).toBeNull()
  expect(clock(24 * 60, now => ({ lapsOver: 3, onHold: now < 60 * MINUTE }))!.minute).toBeGreaterThanOrEqual(79)
})

it('does not count the hours in which the whole computer slept', () => {
  const patience = new Patience(longestQuiet(5), EACH, 0)
  const sign = (at: number) => ({ at, lapsOver: 1, onHold: false })
  expect(patience.look(EACH, sign(EACH))).toBeNull()
  const morning = 8 * 60 * MINUTE
  expect(patience.look(morning, sign(EACH))).toBeNull()
  expect(patience.look(morning + EACH, sign(morning + EACH))).toBeNull()
})

/** A real program with a very impatient watchdog. */
const program = (body: string) =>
  new Promise<{ code: number | null; said: string; ms: number }>(done => {
    const from = JSON.stringify(new URL('../src/watchdog.ts', import.meta.url).href)
    const text = `import { watchOver } from ${from}
      const watch = (more = {}) => watchOver({ longest: 1_000, each: 100, lapsOver: () => 0, onHold: async () => false, ...more })
      ${body}`
    const [child, began] = [spawn(process.execPath, ['--input-type=module', '-e', text]), Date.now()]
    // Without this, a watchdog that does nothing would leave its program running.
    const enough = setTimeout(() => child.kill('SIGKILL'), 15_000)
    let said = ''
    child.stderr.on('data', chunk => (said += chunk))
    child.on('close', code => (clearTimeout(enough), done({ code, said, ms: Date.now() - began })))
  })
const ALIVE = 'setTimeout(() => process.exit(0), 6_000)'

it(
  'really ends a program with a failure, also when that is stuck in a loop or waits for ever',
  async () => {
    const waiting = await program(`watch({ onHold: () => new Promise(() => {}) }); setInterval(() => {}, 1_000)`)
    // Only its database hangs, and that must not keep it from saying that it is still there.
    expect(waiting).toMatchObject({
      code: 1,
      said: expect.stringMatching(/^watchdog: No lap has ended.*although laps are due\. Ending it/),
    })
    const looping = await program(`watch(); setTimeout(() => { for (;;); }, 300)`)
    expect(looping).toMatchObject({ code: 1, said: expect.stringMatching(/^watchdog: No lap has ended/) })
    // It was interrupted, and did not have to be killed.
    expect(looping.ms).toBeLessThan(9_500)
  },
  40 * SECOND,
)

it(
  'does nothing after a normal stop, on hold, or while laps end',
  async () => {
    const quiet = [
      `await watch().stop(); ${ALIVE}`,
      `watch({ onHold: async () => true }); ${ALIVE}`,
      `let n = 0; watch({ lapsOver: () => n++ }); ${ALIVE}`,
    ]
    for (const body of quiet) expect(await program(body)).toMatchObject({ code: 0, said: '' })
  },
  60 * SECOND,
)
