import type { Mirror, Signal, Status } from '@orbit/sdk'

const dollars = (atoms: string) => `$${(Number(atoms) / 1e7).toLocaleString('en', { maximumFractionDigits: 2 })}`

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
      title: stop && status.dollar === 'stopped' ? `The dollar stopped at ${stop.venueName}: ${stop.reason}` : 'The dollar is going round',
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
    for (const r of mirror.routes) {
      // The newest look may be a good one already. What was wrong is in the one that said no.
      const last = r.bad?.last
      found.push({
        key: `mainnet/${r.route}/${r.amount}`,
        network: 'mainnet',
        place: r.name,
        size: r.amount,
        severity: 'would stop',
        good: r.confirmed === 'unknown' ? null : r.confirmed === 'good',
        title:
          r.confirmed === 'bad'
            ? `${dollars(r.amount)} would not get home by "${r.name}"${last?.stoppedAt ? `. It would stop at ${last.stoppedAt}` : ''}`
            : `${dollars(r.amount)} would get home by "${r.name}"`,
        detail: { route: r.route, now: r.now, ...last, first: r.bad?.first ?? null },
      })
    }
  }
  return found
}
