import { type Mirror, type Signal, type Status, type Stop, type Watched, whereAndWhy } from '@orbit/sdk'

const dollars = (atoms: string) => `$${(Number(atoms) / 1e7).toLocaleString('en', { maximumFractionDigits: 2 })}`

/** One thing on the real network. The newest look may be a good one already, so the reason comes from the one that said no. */
const told = (key: string, place: string, severity: Signal['severity'], w: Watched, title: { good: string; bad: string }): Signal => ({
  key,
  network: 'mainnet',
  place,
  size: null,
  severity,
  good: w.confirmed === 'unknown' ? null : w.confirmed === 'good',
  title: w.confirmed === 'bad' ? title.bad : title.good,
  detail: { now: w.now, ...w.bad?.last, first: w.bad?.first ?? null },
})

const stopped = (stop: Stop) => {
  const { place, why } = whereAndWhy(stop)
  return stop.found ? `The dollar stopped. ${why}` : `The dollar stopped at ${place}: ${why}`
}

/**
 * What is good and bad right now. `good: null` means that we cannot tell. That never opens an alert about a route, and
 * never closes one: losing sight is a problem of ours, and has an alert of its own.
 */
export function signals(status: Status, mirror: Mirror, o: { upSeconds: number; watchSeconds: number | null }): Signal[] {
  const found: Signal[] = []
  if (status.everyMinutes) {
    const stop = status.lastLap?.report?.stoppedAt
    found.push({
      key: 'testnet/R01',
      network: 'testnet',
      place: 'The public dollar',
      size: '1',
      severity: 'stopped',
      good: status.dollar === 'stopped' ? false : status.dollar === 'home' ? true : null,
      title: stop && status.dollar === 'stopped' ? stopped(stop) : 'The dollar is going round',
      detail: { run: status.lastLap?.id ?? null, lastHome: status.lastHome, code: stop?.code ?? null, step: stop?.step ?? null },
    })
    // The route may be fine. We are the ones who no longer know.
    const patience = 2 * status.everyMinutes * 60
    const lastNews = Date.now() - Date.parse(status.lastLap?.createdAt ?? '1970')
    const quiet = lastNews > patience * 1_000
    found.push({
      key: 'halley/laps',
      network: 'halley',
      place: 'Our own laps',
      size: null,
      severity: 'lost sight',
      good: quiet ? (o.upSeconds > patience ? false : null) : true,
      title: quiet
        ? 'We have had no result from the public dollar for too long. This says nothing about the route'
        : 'Public laps are giving results',
      detail: { lastResult: status.lastLap?.createdAt ?? null, expectedEveryMinutes: status.everyMinutes },
    })
  }
  found.push({
    key: 'halley/hold',
    network: 'halley',
    place: 'Our own books',
    size: null,
    severity: 'stopped',
    good: !status.onHold,
    title: status.onHold ? `Laps are on hold, because money did not add up: ${status.onHold.why}` : 'Every balance matches its receipt',
    detail: { run: status.onHold?.run ?? null, since: status.onHold?.since ?? null },
  })
  if (o.watchSeconds) {
    found.push({
      key: 'halley/watcher',
      network: 'halley',
      place: 'Our view of the real network',
      size: null,
      severity: 'lost sight',
      good: mirror.current ? true : o.upSeconds > Math.max(3 * o.watchSeconds, 60) ? false : null,
      title: mirror.current ? 'We can see the real network' : 'We have lost sight of the real network. This says nothing about it',
      detail: { lastLook: mirror.latest?.at ?? null, lastSight: mirror.lastSight, why: mirror.latest?.problems[0] ?? null },
    })
    found.push(
      told('mainnet/ledgers', 'Stellar itself', 'stopped', mirror.stellar, {
        bad: 'Stellar itself has stopped. Nothing can move there until it goes on',
        good: 'Stellar goes on',
      }),
      told('mainnet/USDC', 'USDC', 'warning', mirror.dollar, {
        bad: 'USDC is away from one dollar',
        good: 'USDC is worth one dollar',
      }),
    )
    for (const r of mirror.routes) {
      // It may have been like this all along. So nothing new begins, and what is open stays just as it is.
      if (r.limit === null) continue
      const [much, last] = [dollars(r.amount), r.bad?.last]
      const odd = last?.reason === 'too_good'
      const signal = told(`mainnet/${r.route}/${r.amount}`, r.name, odd ? 'warning' : 'would stop', r, {
        bad: odd
          ? `We would not trust ${much} to "${r.name}". ${last.stoppedAt ?? 'The whole trip'} offers too much`
          : `${much} would not get home by "${r.name}"${last?.stoppedAt ? `. It would stop at ${last.stoppedAt}` : ''}`,
        good: `${much} would get home by "${r.name}"`,
      })
      const detail = { route: r.route, ...signal.detail }
      // It ends as news, and whoever hears that must not take it for good news.
      const outcome = `this did not get better. We have not seen ${much} get home this way for a whole day, so from now on we call the way too small for it`
      const limit = r.limit && { good: true, title: `"${r.name}" is too small for ${much}`, closing: { limit: true, outcome } }
      found.push({ ...signal, size: r.amount, detail, ...limit })
    }
  }
  return found
}
