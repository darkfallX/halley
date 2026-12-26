import { StrKey } from '@stellar/stellar-sdk'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import type { Store } from '@orbit/db'
import { ID, type Limits } from './server.ts'
import { shared } from './shared.ts'
import type { Shelf } from './shelf.ts'

/** How many copies a visitor may still take this hour. Our own tests use up their own, never those of a visitor beside us. */
export type Turns = Record<'left', (r: FastifyRequest, ours: boolean) => number> &
  Record<'use' | 'giveBack', (r: FastifyRequest, ours: boolean) => void>

type Tools = {
  store: Store
  shelf: () => Shelf | null
  limits: Limits
  refuse: (reply: FastifyReply, status: number, code: string, message: string) => unknown
  turns: Turns
}

/** A private copy of the route, for anyone who wants to break something in secret. */
export function roundRoutes(app: FastifyInstance, { store, shelf, limits, refuse, turns }: Tools) {
  const closed = (reply: FastifyReply) => refuse(reply, 503, 'BUSY', 'there are no private copies here')

  const summary = shared(limits.roundsMs, async () => (await shelf()?.summary()) ?? null)
  app.get(
    '/v1/rounds',
    { schema: { summary: 'Private copies that wait to be broken in secret, and how every round has ended so far' } },
    async (_request, reply) => (await summary()) ?? closed(reply),
  )

  app.post<{ Body: { key: string; ours?: boolean } }>(
    '/v1/rounds',
    {
      schema: {
        summary:
          'Take a private copy of the route. `key` is a public key that you made just for this. Stellar then lets nobody else change anything in it, not even us.',
        body: {
          type: 'object',
          required: ['key'],
          additionalProperties: false,
          properties: {
            key: { type: 'string', pattern: '^G[A-Z2-7]{55}$' },
            ours: { type: 'boolean', description: 'We set this in our own tests. They are counted apart from those of everybody else.' },
          },
        },
      },
    },
    async (request, reply) => {
      const open = shelf()
      if (!open) return closed(reply)
      const { key, ours = false } = request.body
      if (!StrKey.isValidEd25519PublicKey(key)) return refuse(reply, 400, 'BAD_KEY', 'that is not a public key')
      if (turns.left(request, ours) < 1)
        return refuse(reply, 429, 'TOO_MANY_ROUNDS', 'you have taken many copies this hour, please come back later')
      if (open.open >= limits.roundsOpen || (await store.rounds.takenToday()) >= limits.roundsPerDay)
        return refuse(reply, 503, 'BUSY', 'others are playing right now, please try again in a minute')
      // Whoever gets no copy keeps the turn, so asking again a minute later costs nothing.
      turns.use(request, ours)
      const id = await open.take(key, ours).catch(error => {
        turns.giveBack(request, ours)
        throw error
      })
      if (!id) turns.giveBack(request, ours)
      return id
        ? reply.code(202).send({ id })
        : refuse(reply, 503, 'NONE_READY', 'the next copy is being made, please try again in a minute')
    },
  )

  app.get<{ Params: { id: string }; Querystring: { after?: string; cards?: 'yes' | 'no' } }>(
    '/v1/rounds/:id',
    {
      schema: {
        summary: 'One round as it is now: where the dollar is, what it found, and what was really done. `after` waits for something newer.',
        params: ID,
        querystring: {
          type: 'object',
          additionalProperties: false,
          properties: { after: { type: 'string', pattern: '^[0-9]{1,6}$' }, cards: { type: 'string', enum: ['yes', 'no'] } },
        },
      },
    },
    async (request, reply) => {
      const { after = '0', cards } = request.query
      const round = (await shelf()?.round(request.params.id, Number(after))) ?? null
      if (!round) return refuse(reply, 404, 'NO_SUCH_ROUND', 'there is no such round')
      return cards === 'no' ? { ...round, cards: null } : round
    },
  )
}
