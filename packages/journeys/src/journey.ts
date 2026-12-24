import type { JourneyInfo } from '@orbit/sdk'
import type { Keypair } from '@stellar/stellar-sdk'
import type { ReadOnlyNetwork, KnownCoin } from '@orbit/mirror'
import type { PaidReports } from './shop.ts'
import type { Looks } from './tabs.ts'
import type { Trip } from './trip.ts'

/** What a trip may use besides its own fresh account. */
export type Kit = {
  /** Publish our two price feeds. They hold no money. */
  feeders: [Keypair, Keypair]
  /** Pays fees for others, and changes our own rules. */
  sponsor: Keypair
  /** The web address of our own shop, and the account it is paid on. */
  shop: string
  seller: Keypair
  looks: Looks
  reports: PaidReports
  /** Everything we sign can be checked against this. */
  evidenceKey: string
  /** Crosses to the other network and back. It keeps the same two accounts, so that nothing is stranded. */
  traveller: Keypair
  arcKey: `0x${string}`
  /** Looks at the real network. It has no way to send. */
  real: ReadOnlyNetwork
  coins: KnownCoin[]
}
export type Journey = JourneyInfo & {
  run: (trip: Trip, kit: Kit) => Promise<void>
  /** An extra last step, taken only when the dollar came from another trip and has to go back to its account. */
  giveBack?: JourneyInfo['steps'][number]
}
export const stepsOf = (j: Journey, carrying: boolean) => (carrying && j.giveBack ? [...j.steps, j.giveBack] : j.steps)
