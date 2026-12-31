import { StrKey } from '@stellar/stellar-sdk'
import {
  BaseError,
  HttpRequestError,
  TimeoutError,
  http,
  createPublicClient,
  defineChain,
  encodeFunctionData,
  erc20Abi,
  keccak256,
  pad,
  parseAbi,
  parseEventLogs,
  type Hex,
  type TransactionReceipt,
} from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import type { CrossingRow, Store } from '@orbit/db'
import type { JourneyTx, Move } from '@orbit/sdk'
import { type Chain, bytes, call } from '@orbit/stellar'
import type { Keypair } from '@stellar/stellar-sdk'
import { AppFault } from './fault.ts'
import { patiently } from './patience.ts'

/** Circle's own contracts, from developers.circle.com/cctp. The code is what we looked at on 2026-12-23. */
export const CIRCLE = {
  messenger: 'CDNG7HXAPBWICI2E3AUBP3YZWZELJLYSB6F5CC7WLDTLTHVM74SLRTHP',
  transmitter: 'CBJ6MTCKKZG73PMDZCJMSFRD7DQEMI4FKDH7CGDSV4W6FHCRBCQAVVJY',
  forwarder: 'CA66Q2WFBND6V4UEB7RD4SAXSVIWMD6RA4X3U32ELVFGXV5PJK4T4VSZ',
  code: {
    messenger: 'a04c09f4bf064cfafb7e4e931752de15a216af1d59373bdd9d53908e7d29a9fe',
    transmitter: '8927f7389410044b35b1d3d0d7d42ea4ed0677dea18cb1bd89be4a980566c614',
    forwarder: 'caa4d100b5d102c07db3ff08d4c53f1f89562e8bbbf45e8bab593b1d99c1dec5',
  },
  api: 'https://iris-api-sandbox.circle.com',
} as const
/** Arc's test network. Its dollar is also what pays its fees. */
export const ARC = {
  domain: 26,
  messenger: '0x8FE6B999Dc680CcFDD5Bf7EB0974218be2542DAA',
  transmitter: '0xE737e5cEBEEBa77EFE34D4aa090756590b1CE275',
  usdc: '0x3600000000000000000000000000000000000000',
} as const
export const STELLAR_DOMAIN = 27
/** Asks Circle to deliver on the other side for us. From Circle's forwarding service page. */
export const PLEASE_DELIVER = '636374702d666f72776172640000000000000000000000000000000000000000'

const arcChain = defineChain({
  id: 5_042_002,
  name: 'Arc test network',
  nativeCurrency: { name: 'USDC', symbol: 'USDC', decimals: 18 },
  rpcUrls: { default: { http: ['https://rpc.testnet.arc.io'] } },
})
/** Each wait is twice as long as the one before, so this puts up with about as much silence as we do from Stellar. */
export const arc = createPublicClient({ chain: arcChain, transport: http(undefined, { retryCount: 8, retryDelay: 500, timeout: 20_000 }) })
/** Arc's own server forgets a transaction after about a week. This one keeps them longer. */
const arcArchive = createPublicClient({
  chain: arcChain,
  transport: http('https://arc-testnet.drpc.org', { retryCount: 8, retryDelay: 500, timeout: 20_000 }),
})
/** What Arc's public record says about a transaction. Null only when neither server knows it. */
export async function arcReceipt(hash: Hex) {
  for (const server of [arc, arcArchive]) {
    const found = await server.getTransactionReceipt({ hash }).catch(error => {
      if (/could not be found/i.test(String(error))) return null
      throw error
    })
    if (found) return found
  }
  return null
}
/** We heard nothing usable from Arc. That is never a "no". */
export const arcWasSilent = (error: unknown) =>
  error instanceof BaseError && error.walk(e => e instanceof HttpRequestError || e instanceof TimeoutError) !== null
export const messengerAbi = parseAbi([
  'function depositForBurnWithHook(uint256 amount, uint32 destinationDomain, bytes32 mintRecipient, address burnToken, bytes32 destinationCaller, uint256 maxFee, uint32 minFinalityThreshold, bytes hookData)',
])
export const transmitterAbi = parseAbi([
  'function receiveMessage(bytes message, bytes attestation) returns (bool)',
  'function usedNonces(bytes32) view returns (uint256)',
])

/** Stellar counts seven decimals and every other network six. The last digit cannot cross, so it stays behind. */
export const canCross = (atoms: bigint) => ({ crosses: (atoms / 10n) * 10n, stays: atoms % 10n })
export const contractBytes = (id: string): Hex => `0x${Buffer.from(StrKey.decodeContract(id)).toString('hex')}`
/** Tells Circle's forwarder on Stellar who the money is really for. */
export function forwardTo(account: string): Hex {
  if (!StrKey.isValidEd25519PublicKey(account)) throw new Error(`${account} is not a Stellar account`)
  const who = Buffer.from(account, 'utf8')
  const data = Buffer.alloc(32 + who.length)
  data.writeUInt32BE(who.length, 28)
  who.copy(data, 32)
  return `0x${data.toString('hex')}`
}

export const arcBalance = (who: Hex) => arc.readContract({ address: ARC.usdc, abi: erc20Abi, functionName: 'balanceOf', args: [who] })

export const ARC_USDC = `USDC:${ARC.usdc}`
export function arcMoves(receipt: Pick<TransactionReceipt, 'logs'>, who: string): bigint {
  // The dollar itself logs in six decimals. Anything else that logs a transfer here is not the dollar.
  const logs = parseEventLogs({
    abi: erc20Abi,
    eventName: 'Transfer',
    logs: receipt.logs.filter(l => l.address.toLowerCase() === ARC.usdc),
  })
  const same = (a: string) => a.toLowerCase() === who.toLowerCase()
  return logs.reduce((sum, { args }) => sum + (same(args.to) ? args.value : 0n) - (same(args.from) ? args.value : 0n), 0n)
}
/** What one Arc transaction did, from Arc's own record. Fees are left out, as everywhere else. */
export async function arcTx(hash: Hex, who: string): Promise<Omit<JourneyTx, 'sentBy'>> {
  const receipt = await arc.waitForTransactionReceipt({ hash, timeout: 300_000, pollingInterval: 1_000 })
  const atoms = arcMoves(receipt, who)
  const moves: Move[] = atoms ? [{ who, coin: ARC_USDC, atoms: atoms.toString() }] : []
  return { network: 'arc-testnet', hash, ledger: Number(receipt.blockNumber), ok: receipt.status === 'success', fee: null, moves }
}

/** Signs, tells us the hash, and only then sends. */
export async function sendOnArc(key: Hex, to: Hex, data: Hex, saved: (hash: Hex) => Promise<void>) {
  const account = privateKeyToAccount(key)
  const [nonce, gas, fees] = await Promise.all([
    arc.getTransactionCount({ address: account.address, blockTag: 'pending' }),
    arc.estimateGas({ account, to, data }),
    arc.estimateFeesPerGas(),
  ])
  const signed = await account.signTransaction({
    chainId: arcChain.id,
    type: 'eip1559',
    nonce,
    to,
    data,
    gas: (gas * 12n) / 10n,
    maxFeePerGas: fees.maxFeePerGas,
    maxPriorityFeePerGas: fees.maxPriorityFeePerGas,
  })
  const hash = keccak256(signed)
  await saved(hash)
  // Arc runs the same signed bytes once, however often they are sent, so after silence they are sent again. Its answer may
  // have been lost after it had taken them, and then it only says "already known". So from then on its own record decides.
  let lost = false
  const send = () =>
    arc.sendRawTransaction({ serializedTransaction: signed }).then(
      () => null,
      (error: unknown) => {
        if (!arcWasSilent(error)) return error
        lost = true
        throw error
      },
    )
  const problem = await patiently(send).catch((error: unknown) => error)
  if (problem && !lost) throw problem
  return arcTx(hash, account.address).catch((error: unknown) => Promise.reject(problem ?? error))
}
export const approveOnArc = (atoms: bigint) => encodeFunctionData({ abi: erc20Abi, functionName: 'approve', args: [ARC.messenger, atoms] })
export const leaveArc = (atoms: bigint, home: string) => {
  const door = contractBytes(CIRCLE.forwarder)
  return encodeFunctionData({
    abi: messengerAbi,
    functionName: 'depositForBurnWithHook',
    args: [atoms, STELLAR_DOMAIN, door, ARC.usdc, door, 0n, 2000, forwardTo(home)],
  })
}
export const arcSide = (who: Hex) => pad(who, { size: 32 }).slice(2)

type Message = {
  message: Hex
  attestation: string
  status: string
  eventNonce: string
  forwardTxHash?: string | null
  forwardState?: string | null
  decodedMessage?: { destinationDomain: string } | null
}
export const circle = <T>(path: string): Promise<T | null> =>
  patiently(async () => {
    const answer = await fetch(CIRCLE.api + path, { signal: AbortSignal.timeout(20_000) })
    if (answer.status === 404) return null
    if (answer.ok) return (await answer.json()) as T
    throw new Error(`Circle answered ${answer.status}`)
  })

/** Waits for Circle to approve what has already left. Asking is harmless, so it can be repeated for as long as it takes. */
export async function approval(store: Store, c: Pick<CrossingRow, 'direction' | 'source_tx'>, minutes = 20): Promise<Message> {
  const from = c.direction === 'to-arc' ? STELLAR_DOMAIN : ARC.domain
  for (const until = Date.now() + minutes * 60_000; Date.now() < until; ) {
    const found = (await circle<{ messages: Message[] }>(`/v2/messages/${from}?transactionHash=${c.source_tx}`))?.messages[0]
    if (found?.status === 'complete' && found.attestation.startsWith('0x')) {
      await store.approveCrossing(c.source_tx, found.message, found.attestation)
      if (c.direction === 'to-stellar' || found.forwardTxHash) return found
      if (found.forwardState === 'FAILED') throw new AppFault('Circle approved it, but could not deliver it')
    }
    await new Promise(done => setTimeout(done, 3_000))
  }
  throw new AppFault(
    `Circle has not finished after ${minutes} minutes. The money is on its way, and we will look again. Nothing will be sent twice`,
  )
}

const plain = (hex: string) => bytes(hex.replace(/^0x/, ''))
/** Anyone may deliver. The money can only go to the account named when it left. */
export const deliver = (message: string, attestation: string) =>
  call(CIRCLE.forwarder, 'mint_and_forward', plain(message), plain(attestation))
export const nonceOf = (message: string) => message.replace(/^0x/, '').slice(24, 88)
export const wasDelivered = (chain: Chain, message: string) =>
  chain.read(CIRCLE.transmitter, 'is_nonce_used', plain(nonceOf(message))) as Promise<boolean>

/** Finishes every crossing that was left half way. It only ever delivers. It never sends money across again. */
export async function finishCrossings(store: Store, chain: Chain, courier: Keypair, minutes = 20) {
  const done: { left: string; direction: string; arrived: string }[] = []
  for (const c of await store.crossings('unfinished')) {
    if (!(await reallyLeft(chain, c))) {
      await store.dropCrossing(c.source_tx)
      done.push({ left: c.source_tx, direction: c.direction, arrived: 'it never left, so nothing is missing' })
      continue
    }
    const found = await approval(store, c, minutes)
    let arrived = found.forwardTxHash ?? null
    if (c.direction === 'to-stellar' && !(await wasDelivered(chain, found.message)))
      arrived = (await chain.send(courier, deliver(found.message, found.attestation))).hash
    await store.finishCrossing(c.source_tx, arrived)
    done.push({ left: c.source_tx, direction: c.direction, arrived: arrived ?? 'someone else had already delivered it' })
  }
  return done
}
async function reallyLeft(chain: Chain, c: CrossingRow) {
  if (c.direction === 'to-arc')
    return (await chain.settle(c.source_tx, Math.floor(c.created_at.getTime() / 1000) + 90)).status === 'success'
  const hash = c.source_tx as Hex
  for (let tries = 1; ; tries++) {
    const receipt = await arc.getTransactionReceipt({ hash }).catch(error => {
      if (/could not be found/i.test(String(error))) return null
      throw error
    })
    if (receipt) return receipt.status === 'success'
    // Arc settles in seconds. If it was sent and is still unknown after this, a person should look.
    if (tries === 20) throw new Error(`Arc does not know ${hash}, so we cannot tell whether it left`)
    await new Promise(done => setTimeout(done, 3_000))
  }
}
