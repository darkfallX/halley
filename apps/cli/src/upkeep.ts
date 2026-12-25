import { existsSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { backups, openStore, restore } from '@orbit/db'
import { formatUnits } from '@orbit/domain'
import type { Halley, Operations, Times } from '@orbit/sdk'

const DATABASE = '.data/db'
const COPIES = '.data/backups'

/** Needs the server stopped. While it runs, it makes its own copies. */
export async function backUpNow() {
  if (!existsSync(DATABASE)) throw new Error('there is no database here yet')
  const store = await openStore(DATABASE)
  try {
    console.log(`Saved ${await store.backUp(COPIES, 8)}`)
  } finally {
    await store.close()
  }
}

export async function restoreFrom(file?: string) {
  const [newest] = await backups(COPIES)
  const from = file ?? (newest && `${COPIES}/${newest}`)
  if (!from) throw new Error(`there is no copy in ${COPIES}. Give one with --file`)
  const { movedTo, addedBack } = await restore(from, DATABASE)
  console.log(`The database is now the copy ${from}.${movedTo ? ` What was there before is kept in ${movedTo}.` : ''}`)
  if (addedBack.length)
    console.log(
      `${addedBack.length} dollar(s) had set off for another network after that copy was made. They were added back: ${addedBack.join(', ')}`,
    )
  console.log('Next, run: pnpm orbit reconcile')
}

/** After a person has found out why money did not add up. Needs the server stopped. */
export async function resumeLaps() {
  const store = await openStore(DATABASE)
  try {
    const held = await store.held('R01')
    if (held) await store.resume('R01')
    console.log(
      held
        ? `Laps may leave again. They were on hold since ${time(held.since)}, because ${held.why}. Lap ${held.run}.`
        : 'Laps are not on hold.',
    )
  } finally {
    await store.close()
  }
}

/** How the laps have been running. Written so that a bad day looks like a bad day. */
export async function showOperations(halley: Halley, o: { hours?: string; since?: string; out?: string }) {
  const report = await halley.operations(o.since ? { from: new Date(o.since).toISOString() } : { hours: Number(o.hours ?? 24) })
  const text = operationsText(report)
  console.log(text)
  if (!o.out) return
  await mkdir(dirname(o.out), { recursive: true })
  await writeFile(o.out, `${text}\n`)
  await writeFile(o.out.replace(/\.md$/, '') + '.json', JSON.stringify(report, null, 2) + '\n')
}

const seconds = (n: number | null) => (n === null ? 'not known' : n < 120 ? `${n.toFixed(1)} s` : `${(n / 60).toFixed(1)} min`)
const spread = (t: Times) =>
  t
    ? `half within ${seconds(t.p50)}, 95 of 100 within ${seconds(t.p95)}, worst ${seconds(t.worst)} (${t.n} measured)`
    : 'nothing to measure'
const amount = (units: string | null) => (units === null ? 'not known' : formatUnits(BigInt(units), 7))
const time = (iso: string) => `${iso.slice(0, 16).replace('T', ' ')} UTC`

const share = (part: number, all: number) => `${part}${all ? `, or ${((part / all) * 100).toFixed(1)}%` : ''}`
const WHOSE = { stopped: 'stopped by the app', 'our fault': 'our fault', 'not sent': 'we kept it back', home: 'home' }

export function operationsText(r: Omit<Operations, 'orbits'> & { orbits?: Operations['orbits'] }): string {
  const { laps, orbits, cost, transactions: tx } = r
  const rows: [string, string][] = [
    ['Laps due', laps.everyMinutes ? `${laps.due}, one every ${laps.everyMinutes} minutes` : 'none, the schedule is off'],
    ['Of those, got home', share(laps.dueAndHome, laps.due)],
    ['Laps started', String(laps.started)],
    ['Home', String(laps.home)],
    ['Stopped by the route', String(laps.stopped)],
    ['Failed because of us', String(laps.ourFault)],
    ['Still travelling', String(laps.travelling)],
    ['Never started', `${laps.skipped.reduce((n, s) => n + s.laps, 0)}`],
    ['One lap', spread(laps.seconds)],
    // A server that runs older code says nothing about these.
    ...(orbits
      ? ([
          [
            'Full Orbits due',
            orbits.everyMinutes ? `${orbits.due}, one every ${orbits.everyMinutes} minutes` : 'none, the schedule is off',
          ],
          ['Of those, the dollar got home', share(orbits.dueAndHome, orbits.due)],
          [
            'Full Orbits started',
            `${orbits.started}: ${orbits.home} home, ${orbits.stopped} stopped by an app, ${orbits.ourFault} failed because of us, ${orbits.notSent} kept back, ${orbits.travelling} still travelling`,
          ],
          ['One Full Orbit', spread(orbits.seconds)],
        ] satisfies [string, string][])
      : []),
    ['One transaction, sent to settled', spread(r.settling)],
    [
      'Transactions',
      `${tx.sent} sent: ${tx.landed} landed, ${tx.refused ? `${tx.refused} were turned down, as the trip meant them to be, ` : ''}${tx.failed} failed on Stellar, ${tx.expired} ran out of time, ${tx.waiting} waiting${tx.oldestWaitingSeconds === null ? '' : ` (longest ${seconds(tx.oldestWaitingSeconds)})`}`,
    ],
    ['Network fees', cost.laps ? `${amount(cost.feesPerLap)} test XLM a lap, ${amount(cost.feesTotal)} in all` : 'nothing to measure'],
    [
      'Lost to the exchanges',
      cost.laps ? `${amount(cost.lostPerLap)} test dollars a lap, ${amount(cost.lostTotal)} in all` : 'nothing to measure',
    ],
    ['Left to pay fees with', r.funds ? `${amount(r.funds.xlm)} test XLM` : 'could not look'],
    ['Runs picked up after a stop', String(r.recovered.length)],
    [
      'Dollars between two networks',
      `${r.crossings.began} left, ${r.crossings.arrived} arrived, ${r.crossings.onTheWay} on the way${r.crossings.oldestOnTheWaySeconds === null ? '' : ` (longest ${seconds(r.crossings.oldestOnTheWaySeconds)})`}`,
    ],
    [
      'Looks at the real network',
      `${r.watcher.looks}, of which ${r.watcher.withProblems} had a problem. Longest time without one: ${seconds(r.watcher.longestGapSeconds)}`,
    ],
  ]
  const list = (title: string, lines: string[]) => (lines.length ? `\n\n### ${title}\n${lines.map(l => `- ${l}`).join('\n')}` : '')
  return (
    `## From ${time(r.from)} to ${time(r.to)} (${r.hours.toFixed(1)} hours)\n\n| | |\n|---|---|\n${rows.map(([name, value]) => `| ${name} | ${value} |`).join('\n')}` +
    list(
      'Every lap that did not get home',
      laps.failures.map(f => `${time(f.at)}, ${f.whose === 'route' ? 'the route' : 'our fault'}: ${f.why} (\`${f.id}\`)`),
    ) +
    list(
      'Every Full Orbit whose dollar did not get home',
      (orbits?.failures ?? []).map(f => `${time(f.at)}, ${WHOSE[f.how]}${f.place ? ` at ${f.place}` : ''}: ${f.why} (\`${f.id}\`)`),
    ) +
    list(
      'Each real app, over all of those Full Orbits',
      (orbits?.started ? orbits.apps : []).map(
        a => `${a.place}: got through ${a.worked} times, stopped ${a.stopped} times, dropped by us ${a.dropped} times`,
      ),
    ) +
    list(
      'Times when no lap began',
      laps.skipped.map(s => `${time(s.from)} to ${time(s.to)}, ${s.laps} laps`),
    ) +
    list(
      'Alerts',
      r.alerts.map(
        a =>
          `${time(a.started)}, ${a.key}: ${a.title}. ${a.noticedAfter === null ? '' : `Noticed ${seconds(a.noticedAfter)} after the lap ended. `}${a.ended ? `Over at ${time(a.ended)}` : 'Not over yet'}`,
      ),
    )
  )
}
