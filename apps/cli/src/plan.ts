import { mkdir, writeFile } from 'node:fs/promises'
import { createInterface } from 'node:readline/promises'
import { formatUnits } from '@orbit/domain'
import type { Halley, Moment, Plan, PlanQuestion } from '@orbit/sdk'

const show = (atoms: string) => formatUnits(BigInt(atoms), 7).replace(/\.?0+$/, '')
export type PlanOptions = {
  from?: string | undefined
  to?: string | undefined
  amount?: string | undefined
  lab?: boolean | undefined
  dataset?: string | undefined
  moment?: string | undefined
  first?: string | undefined
  place?: string | undefined
  yes?: boolean | undefined
}

/** From a public answer to a trade of your own: ask, see what the guard says, approve one place, and check the receipt. */
export async function runOwnPlan(halley: Halley, o: PlanOptions) {
  const { id } = await halley.startPlan(await question(halley, o))
  const printed = printer()
  const plan = await follow(halley, id, printed, p => p.state !== 'waiting' && p.state !== 'running')
  if (plan.state === 'your turn') {
    const [coin, other] = plan.terms.sells === 'ODUSD' ? ['ODUSD', 'ODEUR'] : ['ODEUR', 'ODUSD']
    console.log(`\n${show(plan.terms.amount)} ${coin}. What our guard says about each place:`)
    for (const x of plan.offers)
      console.log(
        `  ${x.place.padEnd(8)} ${x.name}: ${x.code ? `refused, code ${x.code} (${x.why})` : `allowed. Pays ${show(x.receives)} ${other}, and never less than ${show(x.atLeast!)}`}`,
      )
    const place = await decide(plan, o)
    if (!place) console.log('\nNothing approved. The plan ends by itself in ten minutes, and nothing is traded.')
    if (!place) return
    const approval = await halley.approvePlan(plan, place)
    console.log(`\nApproved: ${place}, for no less than ${show(approval.atLeast)} ${other}.\n`)
    await halley.executePlan(id)
  }
  await finish(halley, await follow(halley, id, printed, p => p.report !== null || p.state === 'could not finish'))
}

async function question(halley: Halley, o: PlanOptions): Promise<PlanQuestion> {
  const first = o.first ? { first: o.first } : {}
  if (o.dataset) return { dataset: o.dataset, moment: o.moment ?? '', ...first }
  if (!o.from && !o.to) return o.amount ? { amount: o.amount } : {}
  const network = o.lab ? 'testnet' : 'mainnet'
  const answer = await halley.capacity({ network, from: o.from ?? 'USDC', to: o.to ?? 'XLM', amount: o.amount ?? '100' })
  console.log(`Asked ${o.lab ? 'our test pools' : 'the real network, read-only'} (answer ${answer.id}):`)
  for (const c of answer.report.candidates)
    console.log(
      `  ${c.id.padEnd(24)} ${c.asked?.returned ? `${show(c.asked.returned)} ${answer.report.to}, ${c.asked.verdict}` : `nothing: ${c.asked?.why ?? 'no answer'}`}`,
    )
  console.log('The same offers are now being rebuilt on test pools.\n')
  return { capacity: answer.id, ...first }
}

async function decide(plan: Plan, o: PlanOptions): Promise<string | null> {
  if (o.place) return o.place
  const allowed = plan.offers.filter(x => !x.code).sort((a, b) => (BigInt(b.receives) > BigInt(a.receives) ? 1 : -1))
  if (o.yes || !process.stdin.isTTY) return o.yes ? allowed[0]!.place : null
  const ask = createInterface({ input: process.stdin, output: process.stdout })
  const said = (await ask.question(`\nApprove which one? (${allowed.map(x => x.place).join(', ')}, or Enter for none) `)).trim()
  ask.close()
  return said || null
}

function printer() {
  let shown = 0
  return (timeline: Moment[]) => {
    for (const m of timeline.slice(shown)) console.log(`${m.at.slice(11, 19)}  ${m.who.padEnd(9)} ${m.text}`)
    shown = timeline.length
  }
}
async function follow(halley: Halley, id: string, print: (t: Moment[]) => void, done: (p: Plan) => boolean): Promise<Plan> {
  for (let failures = 0; ; ) {
    try {
      const plan = await halley.plan(id)
      failures = 0
      print(plan.timeline)
      if (done(plan)) return plan
    } catch (error) {
      if (++failures > 15) throw error
    }
    await new Promise(next => setTimeout(next, 1_000))
  }
}

async function finish(halley: Halley, { id, report, state }: Plan) {
  if (!report || state === 'could not finish') {
    console.log(
      `\nThat plan could not finish${report?.problem ? `: ${report.problem}` : ', because the server stopped'}. Nothing was shown either way. Please try again.`,
    )
    process.exitCode = 1
    return
  }
  console.log()
  console.log(`First place  ${report.outcome.careless ?? 'not asked'}\nYou          ${report.outcome.halley ?? 'nothing happened'}`)
  console.log(`\n${report.checks.filter(c => c.ok).length} of ${report.checks.length} checks passed: ${state}.`)
  for (const c of report.checks.filter(c => !c.ok)) console.log(`! ${c.what}: expected ${c.expected}, found ${c.found}`)
  for (const limit of report.limits) console.log(`Note: ${limit}`)
  const folder = `evidence/plans/${id}`
  await mkdir(folder, { recursive: true })
  await Promise.all(Object.entries(await halley.experimentEvidence(id)).map(([name, text]) => writeFile(`${folder}/${name}`, text)))
  console.log(`\nSaved in ${folder}. Check it yourself: pnpm orbit experiment verify --bundle ${folder}`)
  if (state !== 'as expected') process.exitCode = 1
}
