import { brotliCompressSync, brotliDecompressSync, constants } from 'node:zlib'
import type { StepState } from '@orbit/domain'

export type Step = { name: string; state: StepState }
/** The report, the signed receipt and the steps of an old run, in about half of the room. */
export type Kept = { report: Record<string, unknown> | null; bundle: Record<string, string>; steps: Step[] }
type Row = { report?: Kept['report']; bundle?: Kept['bundle'] | null }

export const pack = (kept: Kept) => brotliCompressSync(JSON.stringify(kept), { params: { [constants.BROTLI_PARAM_QUALITY]: 9 } })
export const unpack = (packed: Uint8Array) => JSON.parse(brotliDecompressSync(packed).toString('utf8')) as Kept

/** A row as it was before it was packed. Only the columns that were asked for come back. */
export function opened<T extends Row>({ packed, ...row }: T & { packed: Uint8Array | null }): T {
  if (!packed) return row as unknown as T
  const { report, bundle } = unpack(packed)
  return { ...row, report, ...('bundle' in row ? { bundle } : {}) } as unknown as T
}
