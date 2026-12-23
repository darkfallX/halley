/** Public addresses of one deployment. Contains no secrets, so it is committed. */
export type Manifest = {
  network: 'testnet'
  passphrase: string
  deployedAt: string
  issuer: string
  assets: { ODUSD: string; ODEUR: string }
  pools: { A: string; B: string; C: string }
  feeds: string[]
  policy: string
  guard: string
  registry: string
  treasury: string
  reporters: string[]
  code: Record<string, string>
  /** Receipts are only trusted if they were signed with this key. */
  evidenceKey: string
}
