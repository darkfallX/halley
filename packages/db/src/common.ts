import type { Transaction } from '@electric-sql/pglite'

export class Conflict extends Error {
  readonly code: string
  constructor(message: string, code = 'CONFLICT') {
    super(message)
    this.code = code
  }
}
export class LimitReached extends Error {}

export async function takeTurn(tx: Transaction, session: string) {
  const paid = await tx.query(
    'update sessions set runs_left = runs_left - 1 where id = $1 and runs_left > 0 and expires_at > now() returning 1',
    [session],
  )
  if (!paid.rows.length) throw new LimitReached('this session has used all its turns')
}
