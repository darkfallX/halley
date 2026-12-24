import type { LegInfo } from '@orbit/sdk'

const trip = (id: string, route: string, name: string, after?: string[]): LegInfo => ({
  id,
  route,
  name,
  kind: 'trip',
  after: after ?? [],
  carries: after !== undefined,
})
const trial = (id: string, name: string): LegInfo => ({ id, route: 'plan', name, kind: 'trial', after: [], carries: false })

/** One dollar goes through the first four. The rest run beside it, each with money of its own. */
export const LEGS: LegInfo[] = [
  trip('exchange', 'R02', 'Change the dollar and change it back', []),
  trip('choose', 'R03', 'Trade it where our guard allows', ['exchange']),
  trip('lend', 'R04', 'Lend it out and take it back', ['choose']),
  trip('cross', 'R05', 'Send it to another network and back', ['lend']),
  trip('lap', 'R01', 'One lap through our own pools'),
  trip('services', 'R06', 'Pay for services, as a program would'),
  trip('private', 'R07', 'Pay in private'),
  trip('agent', 'R08', 'Let an agent spend, then lose the phone'),
  trip('restricted', 'R09', 'Hold a restricted asset'),
  trial('reroute', 'Be refused by one pool and use a better one'),
  trial('february', "The same choice, in February's empty market"),
  trial('august', "The same choice, just after August's first loss"),
]
