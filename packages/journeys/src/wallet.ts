import {
  MemoryStorage,
  Ed25519Signer,
  KNOWN_AUTH_DIGEST_SCHEMES,
  SmartAccountKit,
  type AuthDigestSigner,
  computeEntryAuthDigest,
  createWebAuthnSigner,
  signerToScVal,
} from 'smart-account-kit'
import { type Keypair, Operation, xdr } from '@stellar/stellar-sdk'
import { type Chain, TESTNET, address, call, i128, list, struct, u32 } from '@orbit/stellar'
import { type Passkey, compact } from './passkey.ts'

/** OpenZeppelin's smart account contracts, version 0.8.0, from the smart-account-kit deployment notes. */
export const ACCOUNTS = {
  code: 'c514d35ea67eaea9bfc1fb3327854c0c06111bc1ddebd4fe217c504c1004b9e1',
  passkeys: 'CC7EKIHQP3TN4CARQDND6CEOY2UXLWWC2X5GHTD5NLAT7BG5GPZIOM3F',
  keys: 'CAAVTMCBXEIBPR64EAASKFXERVPYFZA2JYP5A3BG6PESWEFUJX5IHKN4',
} as const
export const SITE = 'https://halley.example'

/** The library asks the passkey for its public key, works out the account's address, and later proves where it came from. */
export const kitFor = (passkey: Passkey, deployer: Keypair, rpc: string, storage = new MemoryStorage(), site = SITE) =>
  new SmartAccountKit({
    rpcUrl: rpc,
    networkPassphrase: TESTNET.passphrase,
    accountWasmHash: ACCOUNTS.code,
    webauthnVerifierAddress: ACCOUNTS.passkeys,
    ed25519VerifierAddress: ACCOUNTS.keys,
    rpId: new URL(site).hostname,
    rpName: 'Halley',
    allowedOrigins: [site],
    webAuthn: passkey,
    storage,
    deployerSecret: deployer.secret(),
    indexerUrl: false,
  })

export const agentKey = (key: Keypair) => new Ed25519Signer(key, ACCOUNTS.keys)
export const phone = (passkey: Passkey): AuthDigestSigner => ({
  signer: createWebAuthnSigner(ACCOUNTS.passkeys, passkey.publicKey, passkey.id),
  async signAuthDigest(digest) {
    const { response } = await passkey.startAuthentication({
      optionsJSON: { challenge: digest.toString('base64url'), rpId: new URL(SITE).hostname, userVerification: 'required' },
    })
    const part = (text: string) => xdr.ScVal.scvBytes(Buffer.from(text, 'base64url'))
    return Buffer.from(
      struct({
        authenticator_data: part(response.authenticatorData),
        client_data: part(response.clientDataJSON),
        signature: xdr.ScVal.scvBytes(compact(Buffer.from(response.signature, 'base64url'))),
      }).toXDR(),
    )
  },
})

/**
 * Asks the account for permission to do one thing, under one of its rules, and has one signer approve exactly that.
 * What comes back can be sent by anyone willing to pay the fee. It cannot be changed or used twice.
 */
export async function approved(
  chain: Chain,
  payer: string,
  operation: xdr.Operation,
  rule: number,
  who: AuthDigestSigner,
): Promise<xdr.Operation> {
  const draft = await chain.simulate(payer, operation)
  const planned = draft.operations[0]!
  if (planned.type !== 'invokeHostFunction') throw new Error('that is not a contract call')
  const until = (await chain.ledger()) + 60
  const auth = await Promise.all(
    (planned.auth ?? []).map(async entry => {
      if (entry.credentials.type !== 'sorobanCredentialsAddress' && entry.credentials.type !== 'sorobanCredentialsAddressV2') return entry
      const { authDigest } = computeEntryAuthDigest(TESTNET.passphrase, entry, until, [rule], KNOWN_AUTH_DIGEST_SCHEMES[ACCOUNTS.code]!)
      const signature = struct({
        context_rule_ids: list([u32(rule)]),
        signers: xdr.ScVal.scvMap([
          new xdr.ScMapEntry({ key: signerToScVal(who.signer), val: xdr.ScVal.scvBytes(await who.signAuthDigest(authDigest)) }),
        ]),
      })
      const v2 = entry.credentials.type === 'sorobanCredentialsAddressV2'
      const { address: owner, nonce } = v2
        ? (entry.credentials as { addressV2: xdr.SorobanAddressCredentials }).addressV2
        : (entry.credentials as { address: xdr.SorobanAddressCredentials }).address
      const signed = new xdr.SorobanAddressCredentials({ address: owner, nonce, signatureExpirationLedger: until, signature })
      return new xdr.SorobanAuthorizationEntry({
        rootInvocation: entry.rootInvocation,
        credentials: v2
          ? xdr.SorobanCredentials.sorobanCredentialsAddressV2(signed)
          : xdr.SorobanCredentials.sorobanCredentialsAddress(signed),
      })
    }),
  )
  return Operation.invokeHostFunction({ func: planned.func, auth })
}

export const pay = (coin: string, from: string, to: string, atoms: bigint) =>
  call(coin, 'transfer', address(from), address(to), i128(atoms))
/** A rule says who may approve what, and until when. `only` is the one contract it covers. Without it, it covers everything. */
export const addRule = (
  account: string,
  o: { name: string; who: AuthDigestSigner; only?: string; until?: number; policy?: { at: string; settings: xdr.ScVal } },
) =>
  call(
    account,
    'add_context_rule',
    list(o.only ? [xdr.ScVal.scvSymbol('CallContract'), address(o.only)] : [xdr.ScVal.scvSymbol('Default')]),
    xdr.ScVal.scvString(o.name),
    o.until ? u32(o.until) : xdr.ScVal.scvVoid(),
    list([signerToScVal(o.who.signer)]),
    xdr.ScVal.scvMap(o.policy ? [new xdr.ScMapEntry({ key: address(o.policy.at), val: o.policy.settings })] : []),
  )
export const removeRule = (account: string, rule: number) => call(account, 'remove_context_rule', u32(rule))
/** Lets someone else take money later. An agent should never be able to do this. */
export const allowance = (account: string, coin: string, who: string, atoms: bigint, until: number) =>
  call(coin, 'approve', address(account), address(who), i128(atoms), u32(until))
