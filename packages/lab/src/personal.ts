import type { ExperimentReport, Offer, PlanTerms } from '@orbit/sdk'
import { Refused } from '@orbit/stellar'
import { type Bench, type BenchOptions, REASONS, units } from './bench.ts'
import { PLAN_TOO_LONG, type Scenario, experiment } from './index.ts'
import { pays, verdict } from './proposal.ts'

export type Choice = { place: string; atLeast: bigint }
type Hooks = {
  /** Called once the guard has answered about every place. */
  onOffers?: (offers: Offer[]) => void | Promise<void>
  /** Waits for a decision. Null means that nobody chose, so nothing is traded. */
  choose: (offers: Offer[]) => Promise<Choice | null>
}

/** A plan of someone's own: the guard answers on Stellar, they choose, and only exactly what they approved is traded. */
export async function runPlan(terms: PlanTerms, o: BenchOptions & Hooks & { id?: string }): Promise<ExperimentReport> {
  let [offers, choice]: [Offer[], Choice | null] = [[], null]
  const story: Scenario = {
    id: 'plan',
    title: terms.title,
    fault: '',
    expect: '',
    touches: '',
    seconds: 90,
    limits: [
      'Every pool and price feed here is ours, and every coin is a test coin.',
      'We hold the key of the account that trades. It is thrown away afterwards.',
      ...terms.notes,
    ],
    async run(b) {
      const { pools, route, who } = await prepare(b, terms)
      const trade = { route, amount: BigInt(terms.amount), back: terms.sells === 'ODEUR' }
      const [sold, bought] = trade.back ? ['ODEUR', 'ODUSD'] : ['ODUSD', 'ODEUR']
      const wanted = (id: string) => verdict(terms.prices.map(BigInt), trade.amount, pays(terms, id))
      const name = (id: string) => terms.places.find(p => p.id === id)!.name

      await b.answered(
        'halley',
        who,
        { ...trade, venue: pools[terms.first]! },
        wanted(terms.first),
        `${units(trade.amount)} ${sold} through "${name(terms.first)}"`,
      )
      b.outcome.careless = `"${name(terms.first)}" would have paid ${units(pays(terms, terms.first))} ${bought}`

      const look = async (id: string): Promise<Offer> => {
        const order = await b.order({ ...trade, owner: who.publicKey(), venue: pools[id]! })
        const receives = pays(terms, id)
        try {
          const { floor_out } = (await b.chain.read(b.manifest.guard, 'preview', order)) as { floor_out: bigint }
          const close = (receives * 9_950n) / 10_000n
          return {
            place: id,
            name: name(id),
            code: 0,
            why: null,
            receives: `${receives}`,
            atLeast: `${close > floor_out ? close : floor_out}`,
          }
        } catch (error) {
          if (!(error instanceof Refused && error.code)) throw error
          const code = b.inTime(wanted(id), error.code)
          return {
            place: id,
            name: name(id),
            code,
            why: REASONS[code] ?? 'unknown',
            receives: `${receives}`,
            atLeast: null,
          }
        }
      }
      for (const p of terms.places) offers.push(await look(p.id))
      for (const offer of offers) b.check('halley', `"${offer.name}": the guard's answer now`, wanted(offer.place), offer.code, 'simulated')
      await o.onOffers?.(offers)
      if (!offers.some(x => !x.code))
        b.say('halley', 'see', 'Every place was refused, so there is nothing to choose. The money stays where it is')

      choice = offers.some(x => !x.code) ? await o.choose(offers) : null
      const { usd, eur } = await b.holds(who.publicKey())
      if (!choice) {
        b.check('halley', 'nothing was approved, so nothing moved', units(trade.amount), units(trade.back ? eur : usd), 'read')
        b.outcome.halley = `Nothing was traded. All ${units(trade.amount)} ${sold} is still there`
        return
      }
      const { place, atLeast } = choice
      b.say('halley', 'see', `Approved: "${name(place)}", for no less than ${units(atLeast)} ${bought}`)
      // The answer above is already old. What counts is the one just before the trade.
      const now = await look(place)
      b.check('halley', `asked again just before trading: the guard's answer`, 0, now.code, 'simulated')
      if (now.code) return
      const { got } = await b.guarded(
        'halley',
        who,
        { ...trade, venue: pools[place]!, atLeast },
        pays(terms, place),
        `${units(trade.amount)} ${sold} through "${name(place)}"`,
      )
      b.check('halley', 'no less arrived than was approved', true, got >= atLeast, 'read')
      b.outcome.halley = `Used "${name(place)}" and received ${units(got)} ${bought}`
    },
  }
  // Some moments had very lopsided markets, so the lab account gets as much as the pools need.
  const float = terms.places.flatMap(p => p.holds).reduce((sum, h) => sum + BigInt(h), 0n)
  const report = await experiment(story, { ...o, float, tooLong: PLAN_TOO_LONG })
  // What was chosen is set inside the story, which TypeScript cannot see.
  const made = choice as Choice | null
  return { ...report, plan: { ...terms, offers, choice: made && { place: made.place, atLeast: `${made.atLeast}` } } }
}

async function prepare(b: Bench, t: PlanTerms) {
  const feeds = [await b.feed('price feed 1', BigInt(t.prices[0])), await b.feed('price feed 2', BigInt(t.prices[1]))]
  const pools: Record<string, string> = {}
  for (const p of t.places) pools[p.id] = await b.poolOf(p.name, BigInt(p.holds[0]), BigInt(p.holds[1]))
  const route = await b.route('PLAN', feeds, Object.values(pools), t.sells === 'ODEUR')
  const who = await b.account('your test account', t.sells === 'ODUSD' ? { usd: BigInt(t.amount) } : { eur: BigInt(t.amount) })
  return { pools, route, who }
}
