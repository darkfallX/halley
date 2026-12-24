import type { Chain } from '@orbit/stellar'
import { Keypair } from '@stellar/stellar-sdk'
import { expect, it } from 'vitest'
import type { LapReport } from '../src/lap.ts'
import type { Manifest } from '../src/manifest.ts'
import { publishLap } from '../src/receipt.ts'

const [a, b, c] = [Keypair.random(), Keypair.random(), Keypair.random()]
const report = { state: 'COMPLETED', startedLedger: 5, legs: [{ ledger: 7 }], accounting: { deployed: '10000000' } } as unknown as LapReport
const manifest = { registry: 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC' } as Manifest

/** A registry that needs two votes. `lost` cannot sign at all. `mute` signs, and we never hear that it landed. */
async function publish({ lost = [], mute = [] }: { lost?: Keypair[]; mute?: Keypair[] }) {
  const votes: string[] = []
  const chain = {
    send: async (who: Keypair) => {
      if (lost.includes(who)) throw new Error('this key is gone')
      if (votes.length === 2) throw new Error('it is already known')
      votes.push(who.publicKey())
      if (mute.includes(who)) throw new Error('no answer')
      return { value: votes.length === 2 }
    },
    read: async () => (votes.length === 2 ? { measured_ledger: 7 } : null),
  } as unknown as Chain
  await publishLap(chain, manifest, report, { 'manifest.json': '{}' }, [a, b, c])
  return votes
}

it('publishes a lap with any two reporters, and asks no third when two will do', async () => {
  const names = (...who: Keypair[]) => who.map(k => k.publicKey())
  expect(await publish({})).toEqual(names(a, b))
  expect(await publish({ lost: [a] })).toEqual(names(b, c))
  expect(await publish({ lost: [b] })).toEqual(names(a, c))
  expect(await publish({ mute: [b] })).toEqual(names(a, b))
})

it('says so when only one reporter is left', async () => {
  await expect(publish({ lost: [a, b] })).rejects.toThrow('this key is gone')
})
