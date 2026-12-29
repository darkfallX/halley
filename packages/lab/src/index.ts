import { randomUUID } from 'node:crypto'
import type { KeyObject } from 'node:crypto'
import { canonical } from '@orbit/domain'
import { type Bundle, sealBundle } from '@orbit/evidence'
import type { ExperimentReport, ScenarioInfo } from '@orbit/sdk'
import { TESTNET } from '@orbit/stellar'
import { Bench, type BenchOptions, whyStopped } from './bench.ts'
import { killedWorker, lostConnection } from './ourselves.ts'
import { realSwap } from './real-swap.ts'
import { badPrices, everythingAtOnce, poorExecution, shrinkingPool, smallVersusLarge } from './trading.ts'
import { revokedAgent, worriedTreasury } from './trust.ts'
import { lockedSavings, lostAnswer, slowBridge } from './waiting.ts'

export { verifyExperiment } from './verify.ts'
export { fromCapacity, fromMoment, pays, standIn, testCase, verdict } from './proposal.ts'
export { type Choice, runPlan } from './personal.ts'
export { Bench, REASONS, type BenchOptions, units } from './bench.ts'
export type Scenario = ScenarioInfo & { limits: string[]; run: (b: Bench) => Promise<void> }

/** A real loss played again, eleven faults on the road, and one for a contract that relies on Halley. */
export const SCENARIOS: Scenario[] = [
  realSwap,
  smallVersusLarge,
  poorExecution,
  badPrices,
  shrinkingPool,
  lockedSavings,
  slowBridge,
  lostAnswer,
  revokedAgent,
  lostConnection,
  killedWorker,
  everythingAtOnce,
  worriedTreasury,
]
export const infoOf = ({ id, title, fault, expect, touches, seconds }: Scenario): ScenarioInfo => ({
  id,
  title,
  fault,
  expect,
  touches,
  seconds,
})

const TOO_LONG = 12 * 60_000
/** A person has to choose in between, so a plan gets longer. */
export const PLAN_TOO_LONG = 25 * 60_000

export async function experiment(scenario: Scenario, o: BenchOptions & { id?: string; tooLong?: number }): Promise<ExperimentReport> {
  const bench = new Bench(o)
  const startedAt = new Date().toISOString()
  let problem: string | null = null
  try {
    const work = scenario.run(bench)
    let timer: NodeJS.Timeout | undefined
    const late = new Promise<never>(
      (_, fail) => (timer = setTimeout(() => fail(new Error('it took too long, so we stopped waiting')), o.tooLong ?? TOO_LONG)),
    )
    await Promise.race([work, late]).finally(() => clearTimeout(timer))
  } catch (error) {
    problem = whyStopped(error, o.manifest)
  }
  // Whatever is still running after this can no longer add to the story.
  bench.end()
  return {
    schema: 1,
    id: o.id ?? randomUUID(),
    scenario: scenario.id,
    network: scenario === lostConnection ? 'the real network, read-only' : TESTNET.name,
    seed: bench.seed,
    startedAt,
    finishedAt: new Date().toISOString(),
    // If we broke down part way, nothing has been shown either way.
    state: bench.checks.some(c => !c.ok) ? 'not as expected' : problem || !bench.checks.length ? 'could not finish' : 'as expected',
    made: bench.made,
    outcome: bench.outcome,
    checks: bench.checks,
    timeline: bench.timeline,
    limits: scenario.limits,
    problem,
  }
}

export function sealExperiment(report: ExperimentReport, key: KeyObject): Bundle {
  return sealBundle(
    { runId: report.id, network: report.network },
    {
      'experiment.json': canonical(report),
      'verify.md':
        'Run `pnpm orbit experiment verify --bundle <this folder>`.\nIt checks our signature, then asks Stellar itself how each transaction ended, how much it moved and which code it gave.\nEverything here is a test coin or a test contract. Nothing has any value.\n',
    },
    key,
  )
}
