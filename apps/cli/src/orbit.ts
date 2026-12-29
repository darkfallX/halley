import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { openStore } from '@orbit/db'
import { formatUnits, parseUnits } from '@orbit/domain'
import type { Bundle } from '@orbit/evidence'
import type { Question } from '@orbit/market'
import { ReadOnlyNetwork, capacity, observe, type Watch } from '@orbit/mirror'
import { labCapacity, recover, verifyLap } from '@orbit/routes'
import { type CapacityPoint, type CapacityReport, Halley, whereAndWhy } from '@orbit/sdk'
import { readManifest, signerOf } from '@orbit/setup'
import { connect, isNoAnswer } from '@orbit/stellar'
import { runExperiment, checkExperiment } from './experiment.ts'
import { finishCrossings } from '@orbit/journeys'
import { loadKeys } from '@orbit/keys'
import { checkJourney, runTrip } from './journey.ts'
import { checkFull, runFull } from './full.ts'
import { countLaps } from './laps.ts'
import { incidents, listen, routes } from './listen.ts'
import { runOwnPlan } from './plan.ts'
import { history, playHistory } from './history.ts'
import { realMoney } from './mainnet.ts'
import { backUpNow, restoreFrom, resumeLaps, showOperations } from './upkeep.ts'
import { oldWords, say, total } from './rows.ts'
import { checkMarks } from './marks.ts'
import { checkSwap, showAccount, showSwaps } from './swaps.ts'
import { typed } from './typed.ts'

const { positionals, values } = typed({
  allowPositionals: true,
  options: {
    help: { type: 'boolean', short: 'h' },
    amount: { type: 'string' },
    bundle: { type: 'string' },
    server: { type: 'string', default: 'http://127.0.0.1:8787' },
    route: { type: 'string' },
    'read-only': { type: 'boolean' },
    json: { type: 'boolean' },
    from: { type: 'string' },
    to: { type: 'string' },
    receive: { type: 'string' },
    scenario: { type: 'string' },
    amounts: { type: 'string' },
    lab: { type: 'boolean' },
    own: { type: 'boolean' },
    dataset: { type: 'string' },
    speed: { type: 'string' },
    delay: { type: 'string' },
    sample: { type: 'string' },
    moment: { type: 'string' },
    first: { type: 'string' },
    place: { type: 'string' },
    yes: { type: 'boolean' },
    hours: { type: 'string' },
    since: { type: 'string' },
    out: { type: 'string' },
    file: { type: 'string' },
    account: { type: 'string' },
    testnet: { type: 'boolean' },
    'no-broadcast': { type: 'boolean' },
  },
})
const manifest = await readManifest()
const USAGE = `Usage:
  pnpm orbit run [--amount 1] [--server URL]
  pnpm orbit verify --bundle evidence/<run>
  pnpm orbit mirror [--route R02] [--json]   (looks at the real network, sends nothing)
  pnpm orbit swaps [--json]   (reads a week of real swaps and says which lost money. About two minutes, sends nothing)
  pnpm orbit swaps <account or transaction> [--json]   (what that account's own swaps lost in up to 90 days. Sends nothing)
  pnpm orbit marks [--server https://...]   (looks up on Stellar whether our prices were there before the swaps that they judge)
  pnpm orbit swaps verify   (asks Stellar again about the real swap of 24 December that lost $21.28)
  pnpm orbit mainnet rehearse --no-broadcast [--route C01|C02] [--account G...]   (one real-money lap, up to the moment of signing. Real prices, sends nothing)
  pnpm orbit mainnet rehearse --testnet   (the same code flies for real, with test money)
  pnpm orbit mainnet verify --bundle <file>   (checks a rehearsal or a flight against the public record)
  pnpm orbit mainnet status | stop
  pnpm orbit capacity [--from USDC --to EURC] [--amount 2500] [--receive 1000]   (how much can safely go. Real network, sends nothing)
  pnpm orbit capacity --lab [--from ODUSD --to ODEUR]   (the same for our own test pools)
  pnpm orbit capacity --scenario depth-v1 [--amounts 1,10000]   (a fixed test case. Needs no network)
  pnpm orbit replay --dataset february|august|december [--speed 60]   (real incidents, second by second. Needs no network)
  pnpm orbit history verify --dataset february   (checks our record against the original ledgers)
  pnpm orbit experiment [--scenario poor-execution]   (breaks something on purpose, on test contracts made just for it)
  pnpm orbit experiment verify --bundle evidence/experiments/<name>
  pnpm orbit full   (one dollar through four apps in turn, about five minutes)
  pnpm orbit full verify --bundle evidence/orbits/<number>
  pnpm orbit plan [--from USDC --to XLM --amount 100]   (rebuilds real offers on test pools, asks our guard, and trades only what you approve)
  pnpm orbit plan --dataset february --moment empty-market   (the same, for a moment from an incident)
  pnpm orbit journey [--route R03]   (sends a test dollar through a real app)
  pnpm orbit journey verify --bundle evidence/journeys/<route>
  pnpm orbit incidents   (what stopped, what would stop, and when we lost sight)
  pnpm orbit listen [testnet|mainnet|halley]   (hear signed alerts on this computer)
  pnpm orbit routes   (how every route has done lately)
  pnpm orbit crossings   (every dollar sent to another network, and whether it arrived)
  pnpm orbit laps [--own] [--json]   (counts our public dollars again from Stellar alone: how many left, came home, or did not. --own counts this copy's)
  pnpm orbit operations [--hours 24]   (how the laps have been running: due, home, failed, times and costs)
  pnpm orbit reconcile   (only while the server is stopped)
  pnpm orbit resume   (lets laps leave again after money did not add up. Find out why first)
  pnpm orbit backup   (only while the server is stopped. It makes its own copies while it runs)
  pnpm orbit restore [--file .data/backups/<name>]   (only while the server is stopped. What was there is kept)`

if (values.help) console.log(USAGE)
else if (positionals[0] === 'run') await run()
else if (positionals[0] === 'verify' && values.bundle) await verify(values.bundle).catch(plainly)
else if (positionals[0] === 'mirror') await mirror()
else if (positionals[0] === 'marks') await checkMarks(values.server).catch(plainly)
else if (positionals[0] === 'swaps' && positionals[1] === 'verify') await checkSwap().catch(plainly)
else if (positionals[0] === 'swaps' && positionals[1]) await showAccount(positionals[1], values.json).catch(plainly)
else if (positionals[0] === 'swaps') await showSwaps(values.json).catch(plainly)
else if (positionals[0] === 'mainnet') await realMoney(positionals[1], values).catch(plainly)
else if (positionals[0] === 'capacity') await howMuch()
else if (positionals[0] === 'replay') await playHistory(values.dataset, values).catch(plainly)
else if (positionals[0] === 'history') await history(positionals[1], values.dataset, values.sample).catch(plainly)
else if (positionals[0] === 'experiment' && positionals[1] === 'verify') await checkExperiment(values.bundle).catch(plainly)
else if (positionals[0] === 'experiment') await runExperiment(new Halley(values.server), values.scenario).catch(plainly)
else if (positionals[0] === 'journey' && positionals[1] === 'verify') await checkJourney(values.bundle).catch(plainly)
else if (positionals[0] === 'journey') await runTrip(new Halley(values.server), values.route).catch(plainly)
else if (positionals[0] === 'full' && positionals[1] === 'verify') await checkFull(values.bundle).catch(plainly)
else if (positionals[0] === 'full') await runFull(new Halley(values.server)).catch(plainly)
else if (positionals[0] === 'listen') await listen(new Halley(values.server), manifest, positionals[1]).catch(plainly)
else if (positionals[0] === 'incidents') await incidents(new Halley(values.server)).catch(plainly)
else if (positionals[0] === 'routes') await routes(new Halley(values.server)).catch(plainly)
else if (positionals[0] === 'plan') await runOwnPlan(new Halley(values.server), values).catch(plainly)
else if (positionals[0] === 'crossings') await crossings().catch(plainly)
else if (positionals[0] === 'reconcile') await reconcile()
else if (positionals[0] === 'laps') await countLaps(values).catch(plainly)
else if (positionals[0] === 'operations') await showOperations(new Halley(values.server), values).catch(plainly)
else if (positionals[0] === 'resume') await resumeLaps().catch(plainly)
else if (positionals[0] === 'backup') await backUpNow().catch(plainly)
else if (positionals[0] === 'restore') await restoreFrom(values.file).catch(plainly)
else console.log(USAGE)

/** Does exactly what a visitor's browser does, through the same public API. */
async function run() {
  const halley = new Halley(values.server)
  const began = Date.now()
  const { id } = await halley.startLap(values.amount ?? '1')
  for await (const event of halley.watch(id)) {
    const { step, to, venue, paid, received, refusedWith } = event.body
    const detail = [venue, paid && `paid ${paid}`, received && `received ${received}`, refusedWith && `refused with code ${refusedWith}`]
      .filter(Boolean)
      .join(', ')
    console.log(
      `${((Date.now() - began) / 1000).toFixed(1).padStart(5)}s  ${step === undefined ? 'lap   ' : `step ${step}`}  ${to ?? 'REQUESTED'}  ${detail}`,
    )
  }
  const bundle = await halley.receipt(id).catch(() => null)
  const { report } = await halley.run(id)
  if (!report || !bundle) {
    console.log('That lap could not run, because of a problem on our side. Please try again.')
    process.exitCode = 1
    return
  }
  const folder = `evidence/${id}`
  await mkdir(folder, { recursive: true })
  await Promise.all(Object.entries(bundle).map(([name, text]) => writeFile(`${folder}/${name}`, text)))
  const { state, stoppedAt, accounting } = report
  const said = stoppedAt && whereAndWhy(stoppedAt)
  console.log(
    `${state}${stoppedAt ? `: ${stoppedAt.fault === 'ours' ? 'our own fault' : said!.place ? `stopped at ${said!.place}` : 'stopped'} (${stoppedAt.step}). ${said!.why.replace(/\.$/, '')}` : ''}. Returned ${formatUnits(BigInt(accounting.returned), 7)} of ${formatUnits(BigInt(accounting.deployed), 7)}. Receipt: ${folder}`,
  )
}

async function verify(folder: string) {
  const names = await readdir(folder)
  const bundle: Bundle = Object.fromEntries(await Promise.all(names.map(async n => [n, await readFile(`${folder}/${n}`, 'utf8')] as const)))
  const rows = Object.entries(await verifyLap(bundle, await signerOf(bundle), await oldWords())).map(([what, verdict]) => ({
    what,
    verdict,
  }))
  for (const r of rows) console.log(say(r))
  total(rows)
}

async function crossings() {
  const all = await new Halley(values.server).crossings()
  for (const c of all)
    console.log(
      `${c.at.slice(0, 16)}  ${c.direction.padEnd(10)} ${c.amount.padStart(12)} USDC  ${c.state.padEnd(8)} left ${c.left.slice(0, 12)}${c.arrived ? `, arrived ${c.arrived.slice(0, 12)}` : ''}`,
    )
  if (!all.length) console.log('No dollar has crossed yet.')
}

async function reconcile() {
  const [chain, store] = [await connect(), await openStore('.data/db')]
  try {
    const found = await recover(store, chain)
    const crossed = await finishCrossings(store, chain, (await loadKeys()).traveller)
    console.log(found.length || crossed.length ? [...found, ...crossed] : 'Nothing was left unfinished.')
  } finally {
    await store.close()
  }
}

/** Needs no server, key or account: it only reads the real network. */
async function mirror() {
  const watch: Watch = JSON.parse(await readFile('config/mainnet/watch.json', 'utf8'))
  const seen = await observe(new ReadOnlyNetwork(watch), values.route ? [values.route] : undefined)
  if (values.json) return console.log(JSON.stringify(seen, null, 2))
  const usd = (text: string) => (Number(text) / 1e14).toFixed(5)
  console.log(
    `The real Stellar network, read-only. ${seen.at}, ledger ${seen.ledgers?.from} to ${seen.ledgers?.to}, from ${seen.provider}.\nNothing is sent and no real money moves. Network fees are not counted.\n`,
  )
  for (const [coin, p] of Object.entries(seen.prices)) {
    console.log(
      `${coin}  ${p.usd ? `$${usd(p.usd)}` : 'no agreed price'}  ${p.used.map(u => `${u.source} ${usd(u.usd)}`).join(', ')}${p.rejected.length ? `  (not used: ${p.rejected.map(r => `${r.source}, ${r.why}`).join('; ')})` : ''}`,
    )
  }
  for (const [coin, i] of Object.entries(seen.issuers))
    if (i)
      console.log(
        `${coin}'s issuer ${i.canFreeze ? 'can' : 'cannot'} freeze it, ${i.canTakeBack ? 'can' : 'cannot'} take it back, and ${i.mustApproveHolders ? 'must' : 'does not have to'} approve who holds it.`,
      )
  const units = (atoms: string) => (Number(atoms) / 1e7).toLocaleString('en', { maximumFractionDigits: 4 })
  for (const route of new Set(seen.laps.map(l => l.route))) {
    const laps = seen.laps.filter(l => l.route === route)
    console.log(`\n${route}  ${laps[0]!.name}`)
    for (const l of laps)
      console.log(
        `  $${units(l.amount).padEnd(7)} ${l.state.padEnd(20)} ${l.returned ? `back: ${units(l.returned)}` : l.stoppedAt ? `stops at ${l.stoppedAt}` : 'cannot tell'}${l.why ? `  (${l.why})` : ''}`,
      )
  }
  for (const text of [
    ...seen.changedCode.map(c => `${c} is running different code from the code we checked`),
    ...seen.problems,
    ...seen.skippedProviders,
  ])
    console.log(`\n! ${text}`)
}

/** How much can safely go this way, and what stops more? Needs no server, key or account. */
async function howMuch() {
  if (values.scenario && values.scenario !== 'depth-v1') throw new Error('the only fixed test case is depth-v1')
  const question: Question = {
    amount: values.amount ? parseUnits(values.amount, 7) : undefined,
    receive: values.receive ? parseUnits(values.receive, 7) : undefined,
  }
  const ours = values.scenario || values.lab
  const [from, to] = [values.from ?? (ours ? 'ODUSD' : 'USDC'), values.to ?? (ours ? 'ODEUR' : 'USDC')]
  const report = values.scenario
    ? await labCapacity(from, to, question)
    : values.lab
      ? await labCapacity(from, to, question, { live: { chain: await connect(), manifest } })
      : await capacity(new ReadOnlyNetwork(JSON.parse(await readFile('config/mainnet/watch.json', 'utf8')) as Watch), from, to, question)
  if (values.json) return console.log(JSON.stringify(report, null, 2))
  show(
    report,
    values.amounts?.split(',').map(a => parseUnits(a.trim(), 7).toString()),
  )
}

function show(r: CapacityReport, only?: string[]) {
  const where = {
    mainnet: 'the real Stellar network, read-only',
    testnet: 'our test pools, right now',
    model: 'the fixed test case depth-v1',
  }[r.network]
  const n = (atoms: string, digits = 7) => (Number(atoms) / 1e7).toLocaleString('en', { maximumFractionDigits: digits })
  console.log(
    `How much ${r.from} can safely go to ${r.to}? On ${where}. ${r.at}${r.ledgers ? `, ledgers ${r.ledgers.from} to ${r.ledgers.to}` : ''}`,
  )
  console.log(
    `Safe means losing at most ${r.limits.stopLossBps / 100}% at a stop. Nothing is sent, network fees are not counted, and nobody's balance is checked.`,
  )
  const line = (p: CapacityPoint) =>
    `  ${n(p.amount).padStart(17)}  ${p.verdict.padEnd(7)}  ${p.returned ? `${n(p.returned)} ${r.to}, ${Math.abs(p.lossBps! / 100).toFixed(2)}% ${p.lossBps! < 0 ? 'above' : 'below'} fair` : `${p.stoppedAt ?? 'the whole trip'}: ${p.why}`}`
  for (const c of r.candidates) {
    console.log(`\n${c.id === r.best ? '* ' : '  '}${c.name}`)
    for (const p of only ? c.points.filter(p => only.includes(p.amount)) : c.points) console.log(line(p))
    const about = { exact: 'exact', sampled: 'close to it, amounts in between were not tried', incomplete: 'some answers were missing' }[
      c.certainty
    ]
    console.log(
      `  Largest that passed: ${c.largestPassing ? n(c.largestPassing) : 'none'}${c.firstFailing ? `. ${n(c.firstFailing)} fails` : '. No limit found in what we tried'} (${about})`,
    )
    if (c.passing.length > 1)
      console.log(
        `  Passing amounts are in ${c.passing.length} separate ranges: ${c.passing.map(p => `${n(p.from)} to ${n(p.to)}`).join(', ')}`,
      )
    if (c.asked) console.log(`  You asked about: ${line(c.asked).trim()}`)
    if (c.toReceive)
      console.log(
        `  To receive ${n(c.toReceive.wanted)} ${r.to}: ${c.toReceive.send ? `send ${n(c.toReceive.send)} ${r.from}` : 'not possible'}${c.toReceive.why ? ` (${c.toReceive.why})` : ''}`,
      )
    if (c.checks.length)
      console.log(`  Checked against the contracts: ${c.checks.filter(k => k.match).length} of ${c.checks.length} answers match`)
  }
  const winner = r.question.amount
    ? 'brings back the most for that amount'
    : r.question.receive
      ? 'needs the least sent'
      : 'can carry the most'
  console.log(r.best ? `\n* ${winner}.` : '\nNo way is safe for that.')
  for (const p of r.problems) console.log(`! ${p}`)
}

/** A wrong option deserves a sentence, not a stack trace. */
/** 1 means that something is wrong. 3 means that we could not find out, which is never the same thing. */
function plainly(error: unknown) {
  const why = error instanceof Error ? error.message : String(error)
  console.error(isNoAnswer(error) ? `We cannot tell. ${why}. This says nothing about what you asked: try again later.` : why)
  process.exitCode = isNoAnswer(error) ? 3 : 1
}
