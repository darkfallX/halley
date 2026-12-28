import type { SwapPlace } from '@orbit/sdk'

export type Coin = 'USDC' | 'EURC' | 'XLM'
/** `config/mainnet/watch.json`: exactly what may be watched, and the limits for calling it healthy. */
export type Watch = {
  network: 'mainnet'
  passphrase: string
  rpc: string[]
  horizon: string
  assets: Record<Coin, { issuer: string | null; contract: string }>
  /** `code` is the fingerprint of the code we looked at. If it changes, Halley says so. */
  contracts: Record<
    | 'soroswapRouter'
    | 'soroswapPool'
    | 'aquariusEurcPool'
    | 'aquariusXlmPool'
    | 'blendPool'
    | 'reflector'
    | 'redstone'
    | 'redstoneAdapter'
    | 'chainlink',
    { id: string; code: string; from: string }
  >
  chainlinkFeeds: Record<Coin, string>
  /** The two routers whose real swaps we check. */
  swaps: Record<SwapPlace, { id: string; from: string }>
  follow: (keyof Watch['contracts'])[]
  amounts: string[]
  limits: { priceSpreadBps: number; stopLossBps: number; lapLossBps: number; ledgerAgeSeconds: number; ledgerSkew: number }
}
