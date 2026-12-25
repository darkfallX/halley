import { createHash } from 'node:crypto'
import { type rpc, scValToNative, xdr } from '@stellar/stellar-sdk'

/** The ledger's fingerprint of what a contract answered. Null if no contract was asked, or if it was undone. */
function fingerprint(result: xdr.TransactionResult): string | null {
  const inner = result.result
  const first = inner.type === 'txSuccess' ? inner.results[0] : undefined
  if (first?.type !== 'opInner' || first.tr.type !== 'invokeHostFunction') return null
  const { invokeHostFunctionResult: done } = first.tr
  return done.type === 'invokeHostFunctionSuccess' ? Buffer.from(done.success.toBytes()).toString('hex') : null
}
const isOf = (words: string, result: xdr.TransactionResult) =>
  createHash('sha256').update(Buffer.from(words, 'base64')).digest('hex') === fingerprint(result)

/**
 * What a contract answered and announced, word for word.
 *
 * Stellar's servers forget these after about a week. The ledger itself only takes a fingerprint of them, but keeps it for good.
 * So whoever still has the words can show, years later, that they are the right ones. Undefined if a server leaves some out.
 */
export function wordsOf(found: Pick<rpc.Api.GetSuccessfulTransactionResponse, 'returnValue' | 'events' | 'resultXdr'>) {
  if (!found.returnValue) return undefined
  const events = (found.events?.contractEventsXdr ?? []).flat()
  const words = new xdr.InvokeHostFunctionSuccessPreImage({ returnValue: found.returnValue, events }).toXDR('base64')
  return isOf(words, found.resultXdr) ? words : undefined
}

/** The answer in these words, if the ledger has the fingerprint of exactly them. `result` is what the ledger keeps of a transaction. */
export function answerIn(words: string, result: string): { answer: unknown } | null {
  if (!isOf(words, xdr.TransactionResult.fromXDR(result, 'base64'))) return null
  return { answer: scValToNative(xdr.InvokeHostFunctionSuccessPreImage.fromXDR(words, 'base64').returnValue) }
}
