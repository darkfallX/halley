import { type KeyObject, randomBytes, randomUUID } from 'node:crypto'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { type Allow, NotAllowed, greet, sendDue, signals } from '@orbit/alerts'
import { type Store, shownAlert } from '@orbit/db'
import type { Subscription } from '@orbit/sdk'
import { ID, type Limits } from './server.ts'
import { PUBLIC_ORBIT, RECENT, orbitSignals } from './long-way.ts'
import { mirrorOf, statusOf } from './status.ts'

type Tools = {
  store: Store
  key: KeyObject
  allow?: Allow
  limits: Limits
  refuse: (reply: FastifyReply, status: number, code: string, message: string) => unknown
  sessionOf: (header?: string) => Promise<{ id: string } | null>
  visitor: (request: FastifyRequest) => string
}
const NETWORK = { type: 'string', enum: ['testnet', 'mainnet', 'halley'] } as const

export function alertRoutes(app: FastifyInstance, { store, key, allow, limits, refuse, sessionOf, visitor }: Tools) {
  // Addresses are only counted in memory for an hour, never saved.
  const asked = new Map<string, number>()
  const forget = setInterval(() => asked.clear(), 3_600_000).unref()
  app.addHook('onClose', async () => clearInterval(forget))

  app.get<{ Querystring: { open?: string; network?: string; before?: string; limit?: string } }>(
    '/v1/incidents',
    {
      schema: {
        summary: 'What has stopped, what would stop, and when we ourselves lost sight. Newest first.',
        querystring: {
          type: 'object',
          additionalProperties: false,
          properties: {
            open: { type: 'string', enum: ['true', 'false'] },
            network: NETWORK,
            before: { type: 'string', format: 'date-time' },
            limit: { type: 'string', pattern: '^([1-9][0-9]?|100)$' },
          },
        },
      },
    },
    async ({ query }) => ({
      incidents: (
        await store.alerts.list({
          open: query.open === undefined ? undefined : query.open === 'true',
          network: query.network,
          before: query.before,
          limit: Number(query.limit ?? 50),
        })
      ).map(shownAlert),
    }),
  )

  app.post<{ Body: { url: string; network?: string } }>(
    '/v1/subscriptions',
    {
      schema: {
        summary:
          'Hear about it at your own web address. We first send it a word to repeat, so that nobody can sign up an address that is not theirs.',
        body: {
          type: 'object',
          required: ['url'],
          additionalProperties: false,
          properties: { url: { type: 'string', maxLength: 500 }, network: NETWORK },
        },
      },
    },
    async (request, reply) => {
      if (!(await sessionOf(request.headers.authorization))) return refuse(reply, 401, 'NO_SESSION', 'start a session first')
      const tries = (asked.get(visitor(request)) ?? 0) + 1
      asked.set(visitor(request), tries)
      if (tries > limits.subscriptionsPerHour) return refuse(reply, 429, 'TOO_MANY_TRIES', 'too many tries from here this hour')
      if ((await store.alerts.subscribers()) >= limits.subscribersMost)
        return refuse(reply, 503, 'BUSY', 'we cannot take more addresses right now')
      try {
        await greet(request.body.url, key, allow)
      } catch (error) {
        if (error instanceof NotAllowed) return refuse(reply, 400, 'ADDRESS_NOT_CONFIRMED', error.message)
        throw error
      }
      const [id, token] = [randomUUID(), randomBytes(24).toString('base64url')]
      await store.alerts.subscribe(id, token, request.body.url, request.body.network ?? null)
      return reply.code(201).send({ id, token })
    },
  )

  const mine = async (request: FastifyRequest, reply: FastifyReply) => {
    const token = /^Bearer (\S+)$/.exec(request.headers.authorization ?? '')?.[1]
    const found = token ? await store.alerts.subscription((request.params as { id: string }).id, token) : null
    if (!found) refuse(reply, 404, 'NO_SUCH_SUBSCRIPTION', 'there is no such subscription, or that is not its token')
    return found
  }
  app.get(
    '/v1/subscriptions/:id',
    { schema: { summary: 'What we sent you, and what could not be delivered. Needs the token you were given.', params: ID } },
    async (request, reply) => {
      const found = await mine(request, reply)
      if (!found) return reply
      const sent = await store.alerts.deliveries(found.id)
      return {
        id: found.id,
        url: found.url,
        network: found.network,
        active: found.active,
        deliveries: sent.map(d => ({
          id: d.id,
          kind: d.kind,
          state: d.state,
          attempts: d.attempts,
          lastError: d.last_error,
          at: d.created_at.toISOString(),
          incident: (d.body as { incident: { id: string } }).incident.id,
        })),
      } satisfies Subscription
    },
  )
  app.delete('/v1/subscriptions/:id', { schema: { summary: 'Stop, and forget your address', params: ID } }, async (request, reply) => {
    const found = await mine(request, reply)
    if (!found) return reply
    await store.alerts.unsubscribe(found.id)
    return { forgotten: true }
  })
  app.post<{ Params: { id: string }; Body: { incident: string } }>(
    '/v1/subscriptions/:id/seen',
    {
      schema: {
        summary: 'Say that you have seen an incident. You get no more reminders, but you still hear when it is over.',
        params: ID,
        body: {
          type: 'object',
          required: ['incident'],
          additionalProperties: false,
          properties: { incident: { type: 'string', format: 'uuid' } },
        },
      },
    },
    async (request, reply) => {
      const found = await mine(request, reply)
      return found ? { seen: await store.alerts.seen(found.id, request.body.incident) } : reply
    },
  )
}

type Settings = {
  store: Store
  key: KeyObject
  allow?: Allow
  everyMinutes: number | null
  orbitMinutes: number | null
  watchSeconds: number | null
  readyAccounts: () => number
}
/** Compares what we see with what we last said, and tells whoever asked. It can move no money. */
export class Alerter {
  readonly #o: Settings
  readonly #began = Date.now()
  #timer: NodeJS.Timeout | undefined
  #working: Promise<void> = Promise.resolve()
  #stopped = false
  constructor(o: Settings) {
    this.#o = o
  }
  start() {
    this.#working = this.look()
      .catch(error => console.error('alerts:', error instanceof Error ? error.message : error))
      .then(() => {
        if (!this.#stopped) this.#timer = setTimeout(() => this.start(), 5_000)
      })
  }
  async stop() {
    this.#stopped = true
    clearTimeout(this.#timer)
    await this.#working
  }
  async look() {
    const { store, key, allow, watchSeconds, orbitMinutes } = this.#o
    const upSeconds = (Date.now() - this.#began) / 1_000
    const [status, mirror] = [await statusOf(this.#o), await mirrorOf(this.#o)]
    const { opened, closed } = await store.alerts.apply([
      ...signals(status, mirror, { upSeconds, watchSeconds }),
      ...orbitSignals(await store.latestRuns(PUBLIC_ORBIT, RECENT), { everyMinutes: orbitMinutes, upSeconds }),
    ])
    for (const what of opened) console.log(`alert: ${what} started`)
    for (const what of closed) console.log(`alert: ${what} is over`)
    await sendDue(store, key, allow)
  }
}
