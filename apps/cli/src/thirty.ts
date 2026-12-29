/**
 * Runs thirty real swaps again on the test network: fifteen that lost money, and fifteen that did not. Each one gets a new pool
 * with Soroswap's own code and the very amounts that the real pool held. The payment is made as an app would make it, with the
 * payer's own least in it. Then only that one number is raised, the way `raiseMinimum` does it in any app, and it is signed and sent.
 *
 * Nothing here touches the real network. Needs no server, and uses accounts of its own.
 *   node apps/cli/src/thirty.ts [--only 3]            runs them, and saves evidence/swaps/thirty.json
 *   node apps/cli/src/thirty.ts --verify              asks Stellar again about every transaction in that file
 */
import { existsSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { parseArgs } from 'node:util'
import { parseUnits } from '@orbit/domain'
import { loadKeys } from '@orbit/keys'
import { Bench, units } from '@orbit/lab'
import { raiseMinimum, swapInside } from '@orbit/sdk'
import { readManifest } from '@orbit/setup'
import { type Signed, TESTNET, address, call, connect, i128, list, publicRecord, u64 } from '@orbit/stellar'
import { Address, type Transaction, TransactionBuilder } from '@stellar/stellar-sdk'
import { say, total } from './rows.ts'

type Case = {
  tx: string
  at: string
  lost: boolean
  from: string
  to: string
  paid: string
  got: string
  minimum: string
  pool: { in: string; out: string }
  least: string
}
type Sent = { tx: string; ended: 'paid' | 'cancelled'; arrived: string }
type Again = {
  real: string
  lost: boolean
  router: string
  payer: string
  /** As it was, with the payer's own least. Only for the ones that lost: a fair swap does not need two. */
  asItWas: Sent | null
  /** The same payment with the raised least. */
  raised: Sent & { least: string; code: number | null }
}
const FILE = 'evidence/swaps/thirty.json'
const { swaps } = JSON.parse(await readFile('datasets/thirty-swaps.json', 'utf8')) as { swaps: Case[] }
const { values } = parseArgs({ options: { only: { type: 'string' }, verify: { type: 'boolean' } } })
const saved = existsSync(FILE) ? (JSON.parse(await readFile(FILE, 'utf8')) as { swaps: Again[] }).swaps : []

if (values.verify) await verify()
else await fly()

async function fly() {
  const [manifest, keys, chain, second] = [await readManifest(), await loadKeys(), await connect(), await connect(TESTNET.backupRpc)]
  const todo = swaps.filter(s => !saved.some(a => a.real === s.tx)).slice(0, Number(values.only ?? swaps.length))
  const done = [...saved]
  const work = async (line: typeof chain) => {
    for (let s = todo.shift(); s; s = todo.shift()) {
      try {
        done.push(await again(new Bench({ chain: line, adminChain: chain, manifest, keys }), s))
      } catch (error) {
        console.log(`${s.tx.slice(0, 8)} could not finish: ${(error as Error).message}. Run this again to try it once more.`)
        continue
      }
      const order = (a: Again) => swaps.findIndex(c => c.tx === a.real)
      done.sort((a, b) => order(a) - order(b))
      await writeFile(FILE, `${JSON.stringify({ network: 'testnet', madeBy: 'node apps/cli/src/thirty.ts', swaps: done }, null, 1)}\n`)
      const { asItWas, raised } = done.find(a => a.real === s.tx)!
      console.log(
        `${s.tx.slice(0, 8)} ${s.lost ? 'lost' : 'fair'}  ${asItWas ? `as it was: ${asItWas.ended} ${asItWas.arrived}, ` : ''}raised: ${raised.ended} ${raised.arrived}`,
      )
    }
  }
  await Promise.all([work(chain), work(second), work(chain)])
  const [lost, fair] = [done.filter(a => a.lost), done.filter(a => !a.lost)]
  console.log(`\n${lost.filter(a => a.raised.ended === 'cancelled').length} of ${lost.length} that lost were cancelled by Stellar.`)
  console.log(`${fair.filter(a => a.raised.ended === 'paid').length} of ${fair.length} fair ones went through.`)
}

async function again(b: Bench, s: Case): Promise<Again> {
  // Our two test coins stand in for the coins of the real swap: euros for what was paid, dollars for what was bought.
  const { router } = await b.soroswap(BigInt(s.pool.out), BigInt(s.pool.in))
  const payer = await b.account('the payer', { eur: BigInt(s.paid) })
  const me = payer.publicKey()
  const swap = () =>
    call(
      router,
      'swap_exact_tokens_for_tokens',
      i128(BigInt(s.paid)),
      i128(BigInt(s.minimum)),
      list([address(b.eur), address(b.usd)]),
      address(me),
      u64(BigInt(Math.floor(Date.now() / 1_000) + 300)),
    )
  const draft = (await b.chain.simulate(me, swap())).toXDR()
  // The very code that a wallet would use. Here it also has to know the coins and the exchange that were made for this test.
  const id = (contract: string) => Buffer.from(new Address(contract).toBuffer()).toString('hex')
  const known = { coins: { [id(b.eur)]: 'EURC', [id(b.usd)]: 'USDC' }, routers: { [id(router)]: 'Soroswap' } } as const
  const least = BigInt(s.least) > BigInt(s.minimum) ? s.least : s.minimum
  const better = raiseMinimum(draft, least, known)
  if (swapInside(better, known).minimum !== least) throw new Error('the least was not raised')
  const send = async (envelope: string): Promise<Sent & { signed: Signed }> => {
    const before = await b.holds(me)
    const signed = b.chain.sign(TransactionBuilder.fromXDR(envelope, TESTNET.passphrase) as Transaction, payer)
    const outcome = await b.chain.submit(signed)
    if (outcome.status === 'expired') throw new Error('Stellar never picked it up')
    const after = await b.holds(me)
    const arrived = after.usd - before.usd
    // Cancelled means that everything is where it was.
    if (outcome.status === 'failed' && (arrived || after.eur !== before.eur)) throw new Error('money moved in a cancelled swap')
    return { tx: signed.hash, ended: outcome.status === 'success' ? 'paid' : 'cancelled', arrived: units(arrived), signed }
  }
  const { signed, ...first } = await send(better)
  const code = first.ended === 'cancelled' ? ((await b.chain.failureCode(signed.hash)) ?? null) : null
  if (s.lost !== (first.ended === 'cancelled')) throw new Error(`${s.tx} ended as ${first.ended}`)
  let asItWas: Sent | null = null
  if (s.lost) {
    // The cancelled one changed nothing, so the pool is still exactly as it was that day.
    const { signed: _, ...sent } = await send((await b.chain.simulate(me, swap())).toXDR())
    asItWas = sent
  }
  const paid = (asItWas ?? first).arrived
  if (parseUnits(paid, 7) !== BigInt(s.got)) throw new Error(`${s.tx} paid ${paid}, and the real one ${units(BigInt(s.got))}`)
  b.end()
  return { real: s.tx, lost: s.lost, router, payer: me, asItWas, raised: { ...first, least: units(BigInt(least)), code } }
}

type Operations = { _embedded: { records: { asset_balance_changes?: { amount: string; to?: string }[] }[] } }
/** Asks Stellar's public server about every transaction: how it ended, and how much arrived. */
async function verify() {
  const rows: { what: string; verdict: string }[] = []
  for (const s of swaps) {
    const mine = saved.find(a => a.real === s.tx)
    if (!mine) {
      rows.push({ what: `${s.tx.slice(0, 8)} was run again`, verdict: 'missing' })
      continue
    }
    for (const [name, sent] of [
      ['as it was', mine.asItWas],
      [`with the least at ${mine.raised.least}`, mine.raised],
    ] as const) {
      if (!sent) continue
      const found = await publicRecord<{ successful: boolean; source_account: string }>(`/transactions/${sent.tx}`)
      const wanted = sent.ended === 'paid'
      let verdict = !found ? 'missing' : found.successful === wanted && found.source_account === mine.payer ? 'verified' : 'mismatch'
      if (verdict === 'verified' && wanted) {
        const page = await publicRecord<Operations>(`/transactions/${sent.tx}/operations`)
        const came = page?._embedded.records.flatMap(r => r.asset_balance_changes ?? []).filter(c => c.to === mine.payer) ?? []
        if (!came.some(c => parseUnits(c.amount, 7) === BigInt(s.got))) verdict = 'mismatch: another amount arrived'
      }
      rows.push({
        what: `${s.tx.slice(0, 8)} ${s.lost ? 'lost' : 'fair'}, ${name}: ${wanted ? `paid ${sent.arrived}` : 'cancelled by Stellar'}`,
        verdict,
      })
    }
  }
  console.log(rows.map(say).join('\n'))
  total(rows)
}
