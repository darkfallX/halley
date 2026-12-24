import type { Store } from '@orbit/db'
import type { Manifest } from '@orbit/routes'
import type { Chain } from '@orbit/stellar'
import type { JourneyReport } from '@orbit/sdk'
import { type Journey, type Kit, stepsOf } from './journey.ts'
import { type Dollar, Trip } from './trip.ts'

/** Runs a trip that has already been claimed. It always ends in a report, whatever goes wrong. */
export async function runJourney(
  journey: Journey,
  o: { chain: Chain; store: Store; manifest: Manifest; id: string; kit: Kit; dollar?: Dollar | null },
): Promise<JourneyReport> {
  const trip = new Trip({ ...o, info: { ...journey, steps: stepsOf(journey, !!o.dollar) } })
  for (const state of ['PLANNED', 'READY', 'RUNNING'] as const) await o.store.moveRun(o.id, state)
  let problem: unknown = null
  try {
    await journey.run(trip, o.kit)
    const left = trip.steps.find(s => s.result === 'not reached')
    if (left) throw new Error(`"${left.name}" was never run`)
  } catch (error) {
    problem = error ?? new Error('unknown')
  }
  return trip.finish(problem)
}
