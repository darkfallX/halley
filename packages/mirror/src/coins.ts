import type { CoinLook } from '@orbit/sdk'
import { NoAnswer } from '@orbit/market'
import type { Look } from './network.ts'

/** `config/mainnet/coins.json`: which issuer is the real one, and how we know. */
export type KnownCoin = {
  code: string
  issuer: string
  kind: 'stablecoin' | 'treasury'
  company: string
  proof: string
  confirmed: boolean
  from: string
}
type RawAsset = {
  asset_code: string
  asset_issuer: string
  accounts: { authorized: number }
  balances: { authorized: string }
  flags: { auth_required: boolean; auth_revocable: boolean; auth_clawback_enabled: boolean }
}
type Page<T> = { _embedded: { records: T[] } }
const ASK = '100'
/** Enough people hold it that somebody could meet it by accident. */
const WIDELY_HELD = 100

/** Looks at real coins, read-only: who may hold them, who else uses the name, and whether you could get in and out today. */
export function lookAtCoins(look: Look, coins: KnownCoin[]): Promise<CoinLook[]> {
  const { horizon, assets } = look.network.watch
  const kind = (code: string) => `credit_alphanum${code.length > 4 ? 12 : 4}`
  const sell = async (code: string, issuer: string, amount: string, to: string) => {
    const page = (
      await look.get(
        `${horizon}/paths/strict-send?source_asset_type=${kind(code)}&source_asset_code=${code}&source_asset_issuer=${issuer}&source_amount=${amount}&destination_assets=${to}`,
      )
    ).json as Page<{ destination_amount: string }>
    return page._embedded.records.map(r => r.destination_amount).toSorted((a, b) => Number(b) - Number(a))[0] ?? null
  }
  return Promise.all(
    coins.map(async c => {
      const base = {
        code: c.code,
        issuer: c.issuer,
        company: c.company,
        kind: c.kind,
        confirmed: c.confirmed,
        proof: c.proof,
        from: c.from,
      }
      try {
        const { _embedded: found } = (await look.get(`${horizon}/assets?asset_code=${c.code}&limit=200`)).json as Page<RawAsset>
        const real = found.records.find(a => a.asset_issuer === c.issuer)
        if (!real) throw new NoAnswer('Stellar does not list it')
        const others = found.records.filter(a => a.asset_issuer !== c.issuer && a.accounts.authorized >= WIDELY_HELD)
        const got = await sell('USDC', assets.USDC.issuer!, ASK, `${c.code}:${c.issuer}`)
        const back = got && (await sell(c.code, c.issuer, got, `USDC:${assets.USDC.issuer}`))
        return {
          ...base,
          holders: real.accounts.authorized,
          supply: real.balances.authorized,
          mustApproveHolders: real.flags.auth_required,
          canFreeze: real.flags.auth_revocable,
          canTakeBack: real.flags.auth_clawback_enabled,
          /** Other issuers of a coin with the same name. */
          lookalikes: others.length,
          biggestLookalike:
            others
              .toSorted((a, b) => b.accounts.authorized - a.accounts.authorized)
              .map(a => ({ issuer: a.asset_issuer, holders: a.accounts.authorized, supply: a.balances.authorized }))[0] ?? null,
          for100Usdc: got,
          backToUsdc: back,
          why: got ? (back ? null : 'you could buy it, but not sell it back') : "nobody sells it on Stellar's exchange right now",
        }
      } catch (error) {
        return {
          ...base,
          holders: null,
          supply: null,
          mustApproveHolders: null,
          canFreeze: null,
          canTakeBack: null,
          lookalikes: null,
          biggestLookalike: null,
          for100Usdc: null,
          backToUsdc: null,
          why: (error as Error).message,
        }
      }
    }),
  )
}
