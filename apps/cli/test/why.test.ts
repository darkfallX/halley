import { readRefusal } from '@orbit/stellar'
import { expect, it } from 'vitest'
import { TOO_LITTLE, cancelled, kept, whyRow } from '../src/why.ts'

const all = await cancelled()
const words = await kept()

it('was cancelled because too little would arrive, and for no other reason', () => {
  expect(all).toHaveLength(28)
  for (const { tx, router } of all) expect(readRefusal(words[tx]!), tx).toEqual({ code: TOO_LITTLE, by: router })
  expect(Object.keys(words).sort()).toEqual(all.map(s => s.tx).sort())
})
it('believes Stellar before our copy, and says when it used the copy', async () => {
  const [{ tx, router }, other] = [all[0]!, all.find(s => s.router !== all[0]!.router)!]
  const row = (no: unknown, to = router) => whyRow({ refusal: async () => no as never }, 'a swap', tx, to)
  expect(await row({ code: TOO_LITTLE, by: router })).toMatchObject({ verdict: 'verified' })
  expect((await row({ code: 503, by: router })).verdict).toMatch(/^mismatch.*503/)
  expect((await row({ code: TOO_LITTLE, by: other.router })).verdict).toMatch(/^mismatch/)
  expect((await row(null)).verdict).toBe('mismatch: no contract said why')
  const copy = await row(undefined)
  expect(copy).toMatchObject({ verdict: 'verified', what: expect.stringContaining('our copy') })
  expect((await row(undefined, other.router)).verdict).toMatch(/^mismatch/)
  const unknown = await whyRow({ refusal: async () => undefined }, 'a swap', 'nobody knows it', router)
  expect(unknown.verdict).toBe('forgotten')
})
