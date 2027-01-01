/**
 * Runs real swaps from dollars to euros again on the test network: those of one week at Soroswap that we can rebuild exactly, 11 of 15.
 * Each gets a new pool with Soroswap's own code and the very amounts that the real pool held. The one that lost money is paid
 * twice, as it was and with the least that Halley sets. The fair ones are paid with that least only.
 *
 * Nothing here touches the real network. Needs no server, and uses accounts of its own.
 *   node apps/cli/src/euros.ts               runs those that are missing, and saves evidence/swaps/dollars-to-euros.json
 *   node apps/cli/src/euros.ts --verify      asks Stellar again about every transaction in that file
 */
import { existsSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { parseArgs } from 'node:util'
import { parseUnits } from '@orbit/domain'
import { loadKeys } from '@orbit/keys'
import { Bench } from '@orbit/lab'
import { halleysMinimum, lowerOf } from '@orbit/sdk'
import { readManifest } from '@orbit/setup'
import { connect, publicRecord } from '@orbit/stellar'
import { type Raised, type RealCase, type Sent, setUp } from './again.ts'
import { say, total } from './rows.ts'
import { whyRow } from './why.ts'

type Written = { tx: string; at: string; price: string; stellar: string }
type Case = RealCase & { tx: string; at: string; lost: boolean; worth: { outside: string; stellar: string }; written?: Written }
type Again = { real: string; lost: boolean; asItWas: Sent | null; now: Raised; router: string; payer: string }

const FILE = 'evidence/swaps/dollars-to-euros.json'
const { swaps } = JSON.parse(await readFile('datasets/dollars-to-euros.json', 'utf8')) as { swaps: Case[] }
const saved = existsSync(FILE) ? (JSON.parse(await readFile(FILE, 'utf8')) as { swaps: Again[] }).swaps : []
if (parseArgs({ options: { verify: { type: 'boolean' } } }).values.verify) await verify()
else await fly()

async function fly() {
  const [manifest, keys, chain] = [await readManifest(), await loadKeys(), await connect()]
  const done = [...saved]
  const todo = swaps.filter(s => !done.some(a => a.real === s.tx))
  const work = async () => {
    for (let s = todo.shift(); s; s = todo.shift()) {
      try {
        done.push(await again(new Bench({ chain, adminChain: chain, manifest, keys }), s))
      } catch (error) {
        console.log(`${s.tx.slice(0, 8)} could not finish: ${(error as Error).message}. Run this again to try it once more.`)
        continue
      }
      const order = (a: Again) => swaps.findIndex(c => c.tx === a.real)
      done.sort((a, b) => order(a) - order(b))
      await writeFile(FILE, `${JSON.stringify({ network: 'testnet', madeBy: 'node apps/cli/src/euros.ts', swaps: done }, null, 1)}\n`)
      const { asItWas, now } = done.find(a => a.real === s.tx)!
      console.log(`${s.tx.slice(0, 8)} ${asItWas ? `lost: ${asItWas.ended} as it was, ` : 'fair: '}${now.ended} with at least ${now.least}`)
    }
  }
  await Promise.all([work(), work()])
  const count = (lost: boolean, ended: Sent['ended']) => done.filter(a => a.lost === lost && a.now.ended === ended).length
  console.log(`\nLost: ${count(true, 'cancelled')} cancelled, ${count(true, 'paid')} missed.`)
  console.log(`Fair: ${count(false, 'paid')} went through, ${count(false, 'cancelled')} turned away.`)
}

/** Whatever Stellar does is kept, also when it is not what we hoped for. Only a wrong copy of the real swap is thrown away. */
async function again(b: Bench, s: Case): Promise<Again> {
  const { router, payer, swap, send, sendRaised } = await setUp(b, s, 'usd')
  const now = await sendRaised(halleysMinimum(`${lowerOf(BigInt(s.worth.outside), BigInt(s.worth.stellar))}`))
  let asItWas: Sent | null = null
  if (s.lost && now.ended === 'cancelled') {
    // The cancelled one changed nothing, so the pool is still exactly as it was that day.
    const { signed: _, ...sent } = await send((await b.chain.simulate(payer, swap())).toXDR())
    asItWas = sent
  }
  for (const sent of [asItWas, now])
    if (sent?.ended === 'paid' && parseUnits(sent.arrived, 7) !== BigInt(s.got)) throw new Error(`it paid ${sent.arrived}`)
  b.end()
  return { real: s.tx, lost: s.lost, asItWas, now, router, payer }
}

type Operations = { _embedded: { records: { asset_balance_changes?: { amount: string; to?: string }[] }[] } }
type Data = { _embedded: { records: { name?: string; value?: string }[] } }
/** Asks Stellar's public server how each one ended and what arrived, and whether our price was there before the newest swap. */
async function verify() {
  const chain = await connect()
  const rows: { what: string; verdict: string }[] = []
  for (const s of swaps) {
    const mine = saved.find(a => a.real === s.tx)
    if (!mine) rows.push({ what: `${s.tx.slice(0, 8)} was run again`, verdict: 'missing' })
    for (const [name, sent] of [
      ['as it was', mine?.asItWas],
      [`at least ${mine?.now.least}`, mine?.now],
    ] as const) {
      if (!mine || !sent) continue
      const found = await publicRecord<{ successful: boolean; source_account: string }>(`/transactions/${sent.tx}`)
      const paid = sent.ended === 'paid'
      let verdict = !found ? 'missing' : found.successful === paid && found.source_account === mine.payer ? 'verified' : 'mismatch'
      if (verdict === 'verified' && paid) {
        const page = await publicRecord<Operations>(`/transactions/${sent.tx}/operations`)
        const came = page?._embedded.records.flatMap(r => r.asset_balance_changes ?? []).filter(c => c.to === mine.payer) ?? []
        if (!came.some(c => parseUnits(c.amount, 7) === BigInt(s.got))) verdict = 'mismatch: another amount arrived'
      }
      const swap = `${s.tx.slice(0, 8)} ${s.lost ? 'lost' : 'fair'}, ${name}`
      rows.push({ what: `${swap}: ${paid ? `paid ${sent.arrived}` : 'cancelled by Stellar'}`, verdict })
      if (!paid) rows.push(await whyRow(chain, swap, sent.tx, mine.router))
    }
    if (!s.written) continue
    const [note, page] = await Promise.all([
      publicRecord<{ created_at: string }>(`/transactions/${s.written.tx}`),
      publicRecord<Data>(`/transactions/${s.written.tx}/operations`),
    ])
    const says = (name: string) => Buffer.from(page?._embedded.records.find(r => r.name === name)?.value ?? '', 'base64').toString()
    const same = says('price') === s.written.price && says('stellar') === s.written.stellar && note?.created_at === s.written.at
    rows.push({
      what: `${s.tx.slice(0, 8)} our price was on Stellar at ${s.written.at}, before the swap at ${s.at}`,
      verdict: !note ? 'missing' : same && Date.parse(s.written.at) < Date.parse(s.at) ? 'verified' : 'mismatch',
    })
  }
  console.log(rows.map(say).join('\n'))
  total(rows)
}
