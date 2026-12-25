import { deflateRawSync, inflateRawSync } from 'node:zlib'
import { canonical, type StepState } from '@orbit/domain'

export type Step = { name: string; state: StepState }
/** What an old run leaves behind: its report, its signed receipt and its steps. */
export type Kept = { report: Record<string, unknown> | null; bundle: Record<string, string>; steps: Step[] }
/** What is packed, and the one it was packed like, if any. */
export type Packed<T> = T & { packed: Uint8Array | null; pattern: Uint8Array | null }
type Row = { report?: Kept['report'] | unknown; bundle?: Kept['bundle'] | null }

/** The two columns that it takes to open a packed row. */
export const packedIn = (table: 'runs' | 'experiments') =>
  `packed, (select p.packed from ${table} p where p.id = ${table}.packed_like) as pattern`

// Postgres cannot store this character in JSON, so no file ever holds it.
const NEXT = '\0'
const textOf = (packed: Uint8Array, pattern: Uint8Array | null): Buffer =>
  inflateRawSync(packed, pattern ? { dictionary: textOf(pattern, null) } : {})

/**
 * Runs of one kind have nearly the same words in them. So given one that was packed before, only what differs from it takes
 * room, and it is needed again to open this one.
 */
export function pack({ report, bundle, steps }: Kept, pattern: Uint8Array | null): Buffer {
  const names = Object.keys(bundle)
  // The report is one of the signed files too, so it need not be kept twice.
  const same = names.find(name => name.endsWith('.json') && canonical(JSON.parse(bundle[name]!)) === canonical(report))
  const text = [JSON.stringify({ report: same ?? report, steps, names }), ...Object.values(bundle)].join(NEXT)
  return deflateRawSync(text, { level: 9, ...(pattern && { dictionary: textOf(pattern, null) }) })
}

export function unpack(packed: Uint8Array, pattern: Uint8Array | null): Kept {
  const [head, ...texts] = textOf(packed, pattern).toString('utf8').split(NEXT)
  const { report, steps, names } = JSON.parse(head!) as { report: Kept['report'] | string; steps: Step[]; names: string[] }
  const bundle = Object.fromEntries(names.map((name, n) => [name, texts[n]!]))
  return { report: typeof report === 'string' ? JSON.parse(bundle[report]!) : report, bundle, steps }
}

/** A row as it was before it was packed. Only the columns that were asked for come back. */
export function opened<T extends Row>({ packed, pattern, ...row }: Packed<T>): T {
  if (!packed) return row as unknown as T
  const { report, bundle } = unpack(packed, pattern)
  return { ...row, ...('report' in row && { report }), ...('bundle' in row && { bundle }) } as unknown as T
}
