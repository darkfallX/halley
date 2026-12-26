import { mkdir, writeFile } from 'node:fs/promises'
import { formatUnits } from '@orbit/domain'
import {
  NAMES,
  type Loss,
  type Name,
  type Replay,
  Playback,
  build,
  carelessDollar,
  endOf,
  isName,
  load,
  replay,
  TINY_TRADE,
  rulesFor,
  startOf,
  verify,
  withoutTrades,
} from '@orbit/history'
import type { KindReplay } from '@orbit/sdk'

const clock = (at: number) => new Date(at * 1_000).toISOString().slice(11, 19)
const stamp = (at: number) => new Date(at * 1_000).toISOString().slice(5, 19).replace('T', ' ')
const span = (s: number) =>
  s === 60
    ? 'minute'
    : s === 3_600
      ? 'hour'
      : s === 300
        ? '5 minutes'
        : s < 120
          ? `${s} seconds`
          : s < 7_200
            ? `${Math.floor(s / 60)} min ${s % 60} s`
            : `${(s / 3_600).toFixed(1)} hours`
const money = (atoms: string) => Math.round(Number(atoms) / 1e7).toLocaleString('en')
const amount = ({ coin, decimals }: { coin: string; decimals: number }, atoms: string) => {
  const n = Number(formatUnits(BigInt(atoms), decimals))
  return `${n.toLocaleString('en', { maximumFractionDigits: n < 1 ? 4 : n < 1_000 ? 2 : 0 })} ${coin}`
}
const lossOf = (l: Loss) =>
  l.emptied ? amount(l.emptied, l.emptied.amount) : l.usdc === '0' ? `${money(l.xlm)} XLM` : `${money(l.usdc)} USDC`
const named = (text: string | undefined): Name => {
  if (text && isName(text)) return text
  throw new Error(`choose one with --dataset: ${NAMES.join(', ')}`)
}

/** `fetch` builds a record again from the original ledgers. `verify` checks ours against them. */
export async function history(action: string | undefined, dataset: string | undefined, sample: string | undefined) {
  const name = named(dataset)
  if (action === 'fetch') {
    const before = await load(name).catch(() => null)
    const sealed = await build(name, '.data/ledgers', console.log)
    await mkdir('datasets', { recursive: true })
    await writeFile(`datasets/${name}.json`, `${JSON.stringify(sealed)}\n`)
    console.log(
      `${name}: ${sealed.data.facts.length} facts from ${sealed.data.ledgers.length} ledgers. ${!before ? 'New record' : before.digest === sealed.digest ? 'Exactly the same as before' : 'DIFFERENT from before'}`,
    )
    return
  }
  if (action !== 'verify') throw new Error('use history fetch or history verify')
  const checks = await verify(name, sample ? { sample: whole(sample, 'the sample', 1_000) } : {})
  for (const c of checks) console.log(`${c.ok ? 'ok  ' : 'FAIL'} ${c.what} (${c.detail})`)
  console.log(`\n${checks.filter(c => c.ok).length} of ${checks.length} checks pass`)
  process.exitCode = checks.every(c => c.ok) ? 0 : 1
}

const whole = (text: string, what: string, most: number) => {
  const n = Number(text)
  if (!Number.isInteger(n) || n < 0 || n > most) throw new Error(`${what} must be a whole number from 0 to ${most}`)
  return n
}

export async function playHistory(
  dataset: string | undefined,
  o: { speed?: string | undefined; delay?: string | undefined; json?: boolean | undefined },
) {
  const sealed = await load(named(dataset))
  if (o.speed) return live(sealed, Number(o.speed), whole(o.delay ?? '5', 'the delay', 3_600))
  const result = await replay(sealed, o.delay ? { delay: whole(o.delay, 'the delay', 3_600) } : {})
  if (o.json) return console.log(JSON.stringify(result, null, 2))
  show(result, sealed)
  if (sealed.data.name !== 'february') return
  const fork = withoutTrades(sealed, TINY_TRADE)
  console.log(`\n${fork.changed} It was worth less than a thousandth of a cent.`)
  for (const r of (await replay(fork)).rules)
    if (r.origin === 'ours')
      console.log(`  ${r.name}: before the 3 losses it would have said stop ${r.atLosses.refused}, fine ${r.atLosses.allowed}`)
}

/** Plays it out in the terminal and says so each time a rule changes its mind. */
async function live({ data }: Awaited<ReturnType<typeof load>>, speed: number, delay: number) {
  if (!(speed > 0)) throw new Error('the speed must be above zero')
  console.log(
    `${data.title}\nPlaying at ${speed} times real speed. Each rule sees only what was public, ${delay} seconds after it happened.\n`,
  )
  const rules = rulesFor(data)
  const last = new Map<string, string>()
  const losses = [...data.losses]
  for await (const world of new Playback(data, delay).play(speed)) {
    while (losses[0] && losses[0].at <= world.now) {
      const l = losses.shift()!
      console.log(`${clock(l.at)}  LOSS     ${lossOf(l)} ${l.what}`)
    }
    for (const rule of rules) {
      const v = await rule.judge(world)
      if (last.get(rule.id) !== v.state && (v.state !== 'ok' || last.has(rule.id)))
        console.log(
          `${clock(world.now)}  ${v.state === 'alarm' ? 'ALARM   ' : v.state === 'ok' ? 'quiet   ' : 'unsure  '} ${rule.name}: ${v.why}`,
        )
      last.set(rule.id, v.state)
    }
  }
}

function show(r: Replay, { data }: Awaited<ReturnType<typeof load>>) {
  console.log(
    `${data.title}\n${stamp(r.from)} to ${stamp(r.to)} UTC, from ${data.ledgers.length} original ledgers. News reaches us ${r.delay} seconds late.`,
  )
  if (r.kind) showPools(r.kind)
  else if (r.firstLoss !== null)
    console.log(
      `First loss at ${clock(r.firstLoss)}. ${r.losses} in all: ${money(r.rules[0]!.lost.usdc)} USDC${r.rules[0]!.lost.xlm === '0' ? '' : ` and ${money(r.rules[0]!.lost.xlm)} XLM`}.`,
    )
  for (const rule of r.rules) {
    console.log(
      `\n${rule.name}  [${rule.origin === 'ours' ? 'our existing limits, set before we looked' : rule.origin === 'afterwards' ? 'designed afterwards, so it proves less' : rule.origin}]`,
    )
    const first = rule.firstAlarm
    // Losing sight of the pool does not end an alarm. Only hearing that all is well does.
    const alarms: { from: number; to: number }[] = []
    let open = false
    for (const s of rule.stretches) {
      if (s.state === 'alarm' && open) alarms.at(-1)!.to = s.to
      else if (s.state === 'alarm') alarms.push({ from: s.from, to: s.to })
      if (s.state !== 'cannot tell') open = s.state === 'alarm'
    }
    if (alarms.length)
      console.log(
        `  ${alarms.length} alarm${alarms.length > 1 ? 's' : ''}: ${alarms
          .slice(0, 4)
          .map(a => `${stamp(a.from)} to ${clock(a.to)}`)
          .join(', ')}${alarms.length > 4 ? ' and more' : ''}`,
      )
    if (!first) console.log('  Never raised an alarm')
    else {
      const early = first.beforeFirstLoss
      console.log(
        `  First alarm ${clock(first.at)}${early === null ? '' : early > 0 ? `, ${span(early)} before the first loss` : `, ${span(-early)} after the first loss`}. ${first.why}`,
      )
    }
    if (r.losses)
      console.log(
        `  Just before each of the ${r.losses} losses it said: stop ${rule.atLosses.refused}, fine ${rule.atLosses.allowed}, cannot tell ${rule.atLosses.unsure}`,
      )
    if (r.losses && first && r.rules[0] && !r.kind)
      console.log(
        `  Left after that first alarm: ${money(rule.lost.usdcAfterAlarm)} USDC${rule.lost.xlm === '0' ? '' : ` and ${money(rule.lost.xlmAfterAlarm)} XLM`}`,
      )
    if (r.firstLoss !== null && first && first.beforeFirstLoss! > 0)
      for (const l of rule.looking)
        console.log(
          `  Looking every ${span(l.every)}: caught before the first loss from ${((100 * l.beforeFirstLoss) / l.starts).toFixed(0)}% of starting times`,
        )
  }
  if (data.name === 'february') {
    const seconds = Array.from({ length: endOf(data) - startOf(data) }, (_, i) => startOf(data) + i)
    const cents = seconds.filter(s => Number(carelessDollar(data, s, 10_000_000n, 900)?.home ?? 1e7) < 200_000)
    const one = carelessDollar(data, cents[0]!)
    console.log(
      `\nA real dollar with no protection, buying USTRY between ${clock(cents[0]!)} and ${clock(cents.at(-1)!)} (${cents.length} seconds), would have come home as $${formatUnits(BigInt(one!.home!), 7).slice(0, 6)}`,
    )
    for (const every of [60, 300, 3_600])
      console.log(
        `  One dollar every ${span(every)}: ${Math.min(100, (100 * cents.length) / every).toFixed(0)}% chance of being caught in it`,
      )
  }
  for (const note of data.notes) console.log(`! ${note}`)
}

/** What a whole kind of pools held, what a dollar would have brought, and what a warning could have changed. */
function showPools({ emptied, known, others, off }: KindReplay) {
  console.log('\nSix pools were emptied. A swap of about a dollar would have brought back, just before and right after:')
  for (const e of emptied)
    console.log(
      `  ${clock(e.at)}  ${e.name.padEnd(12)} ${(e.back.before / 100).toFixed(2)}%, then ${e.back.after / 100}%. ${amount(e, e.left)} left it`,
    )
  const still = emptied.filter(e => e.at > known.byOurs)
  const spare = (s: number) => (s > 0 ? `${span(s)} before the second pool` : `${span(-s)} after the second pool`)
  console.log(`The first pool paid nothing from then on. That could be known at ${clock(known.at)}, ${spare(known.beforeSecond)}.`)
  console.log(
    `A watch like ours looks once a minute and says stop after two bad looks in a row. The second would have started by ${clock(known.byOurs)}, ${spare(known.byOursBeforeSecond)}. The answer comes when that look is done.`,
  )
  if (still.length) console.log(`Still in the others then, and gone later: ${still.map(e => amount(e, e.held)).join(', ')}.`)
  for (const line of [
    `Swaps were switched off on ${off.pools} pools from ${clock(off.from)} to ${clock(off.to)}.`,
    `${others.pools} of them were not emptied. ${others.falseAlarms || 'None'} of those ran out of a coin in this hour.`,
    `But ${others.emptyAllAlong} had none or almost none of some coin before our record begins, and we did not count them. A watch that had been running longer could have raised a false alarm for ${others.quietByStart} of them.`,
    'And stopping the whole kind would have stopped all of them too.',
    'It would not have saved the first pool.',
    still.length
      ? "It could have reduced the loss, but only if the pools' owner had listened and acted."
      : 'By then all six were empty, so a watch like ours could not have reduced the loss.',
    'Halley did not watch these pools on that day. It did not exist yet.',
  ])
    console.log(line)
}
