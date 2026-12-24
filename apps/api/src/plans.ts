import { randomUUID } from 'node:crypto'
import type { FastifyInstance, FastifyReply } from 'fastify'
import type { PlanRow, Store } from '@orbit/db'
import { parseUnits } from '@orbit/domain'
import { NAMES, type Name, type Sealed } from '@orbit/history'
import { fromCapacity, fromMoment, testCase } from '@orbit/lab'
import type { CapacityReport, Comparison, ExperimentReport, Offer, Plan, PlanQuestion, PlanTerms } from '@orbit/sdk'
import { ID, type Limits } from './server.ts'

type Tools = {
  store: Store
  limits: Limits
  refuse: (reply: FastifyReply, status: number, code: string, message: string) => unknown
  sessionOf: (header?: string) => Promise<{ id: string } | null>
  record: (name: Name) => Promise<Sealed>
  wake: () => void
}
const KEY = {
  type: 'object',
  required: ['idempotency-key'],
  properties: { 'idempotency-key': { type: 'string', minLength: 8, maxLength: 100 } },
} as const
const NAME = { type: 'string', maxLength: 60 } as const
const MOMENT = { type: 'string', maxLength: 40 } as const

/** Plans of your own: ask, see what the guard says, approve one place, and only that is traded. */
export function planRoutes(app: FastifyInstance, { store, limits, refuse, sessionOf, record, wake }: Tools) {
  const make = async (header: string | undefined, key: string, asked: PlanQuestion, reply: FastifyReply) => {
    const session = await sessionOf(header)
    if (!session) return refuse(reply, 401, 'NO_SESSION', 'start a session first')
    const { waiting, today } = await store.plans.counts()
    if (waiting >= limits.plansWaiting || today >= limits.plansPerDay)
      return refuse(reply, 503, 'BUSY', 'too many plans are open, please try again later')
    let terms: PlanTerms
    try {
      const saved = asked.capacity ? await store.capacity<CapacityReport>(asked.capacity) : null
      if (asked.capacity && !saved) return refuse(reply, 404, 'NO_SUCH_ANSWER', 'there is no such answer')
      terms = saved
        ? fromCapacity({ id: saved.id, digest: saved.digest, report: saved.body }, asked.first)
        : asked.dataset
          ? fromMoment(await record(asked.dataset as Name), asked.moment ?? '', asked.first)
          : testCase(asked.amount ? parseUnits(asked.amount, 7) : undefined)
    } catch (error) {
      if (error instanceof RangeError) return refuse(reply, 400, 'CANNOT_PLAN', error.message)
      throw error
    }
    const made = await store.plans.create({ id: randomUUID(), actor: session.id, key, terms, session: session.id })
    wake()
    return reply.code(made.created ? 202 : 200).send(made)
  }

  app.post<{ Body: PlanQuestion }>(
    '/v1/plans',
    {
      schema: {
        summary:
          'Try it yourself on test pools: an amount of your own, a capacity answer, or a moment from an incident. Repeating the same Idempotency-Key gives back the same plan.',
        headers: KEY,
        body: {
          type: 'object',
          additionalProperties: false,
          properties: {
            amount: { type: 'string', pattern: '^[0-9]{1,6}(\\.[0-9]{1,7})?$' },
            capacity: { type: 'string', format: 'uuid' },
            dataset: { type: 'string', enum: NAMES },
            moment: MOMENT,
            first: NAME,
          },
          // Exactly one starting point.
          oneOf: [
            { required: ['capacity'], properties: { amount: false, dataset: false, moment: false } },
            { required: ['dataset', 'moment'], properties: { amount: false, capacity: false } },
            { properties: { capacity: false, dataset: false, moment: false, first: false } },
          ],
        },
      },
    },
    (request, reply) => make(request.headers.authorization, request.headers['idempotency-key'] as string, request.body, reply),
  )
  app.post<{ Params: { name: Name }; Body: { moment: string; first?: string } }>(
    '/v1/replays/:name/fork',
    {
      schema: {
        summary: 'Take one moment of a recorded incident and trade through it yourself, on test pools',
        headers: KEY,
        params: { type: 'object', required: ['name'], properties: { name: { type: 'string', enum: NAMES } } },
        body: { type: 'object', required: ['moment'], additionalProperties: false, properties: { moment: MOMENT, first: NAME } },
      },
    },
    (request, reply) =>
      make(
        request.headers.authorization,
        request.headers['idempotency-key'] as string,
        { dataset: request.params.name, ...request.body },
        reply,
      ),
  )

  app.get<{ Params: { id: string } }>(
    '/v1/plans/:id',
    { schema: { summary: 'What the guard said about each place, and what happened', params: ID } },
    async (request, reply) => {
      const found = await store.plans.get(request.params.id)
      return found ? shown(found) : refuse(reply, 404, 'NO_SUCH_PLAN', 'there is no such plan')
    },
  )

  app.post<{ Params: { id: string }; Body: { digest: string; place: string } }>(
    '/v1/plans/:id/approve',
    {
      schema: {
        summary: 'Approve one place, exactly as it was offered. Nothing is traded yet, and the approval runs out after two minutes.',
        params: ID,
        body: {
          type: 'object',
          required: ['digest', 'place'],
          additionalProperties: false,
          properties: { digest: { type: 'string', maxLength: 100 }, place: NAME },
        },
      },
    },
    async (request, reply) => {
      const session = await sessionOf(request.headers.authorization)
      return session
        ? store.plans.approve(request.params.id, session.id, request.body, limits.approvalSeconds)
        : refuse(reply, 401, 'NO_SESSION', 'start a session first')
    },
  )
  app.post<{ Params: { id: string } }>(
    '/v1/plans/:id/execute',
    { schema: { summary: 'Use the approval, once. The guard is asked again just before the trade.', params: ID } },
    async (request, reply) => {
      const session = await sessionOf(request.headers.authorization)
      if (!session) return refuse(reply, 401, 'NO_SESSION', 'start a session first')
      await store.plans.execute(request.params.id, session.id)
      return reply.code(202).send({ id: request.params.id, state: 'running' })
    },
  )

  app.get(
    '/v1/comparisons',
    { schema: { summary: 'Finished plans: what the first place would have paid, and what the approved one really paid' } },
    async () => ({
      comparisons: (await store.plans.finished(50)).map(compared),
    }),
  )
}

function shown(p: PlanRow): Plan {
  return {
    id: p.id,
    state: p.state,
    createdAt: p.created_at.toISOString(),
    terms: p.plan,
    offers: p.offers,
    offerDigest: p.offer_digest,
    approval: p.approval,
    timeline: p.timeline,
    report: p.report,
  } as Plan
}

function compared(p: PlanRow): Comparison {
  const [terms, offers, report] = [p.plan as PlanTerms, p.offers as Offer[], p.report as ExperimentReport]
  const side = (id: string | undefined) => {
    const offer = offers.find(o => o.place === id)
    return offer ? { place: offer.name, receives: offer.receives, code: offer.code } : null
  }
  const [first, used] = [side(terms.first), side(report.plan?.choice?.place)]
  return {
    id: p.id,
    at: p.created_at.toISOString(),
    title: terms.title,
    basis: terms.basis,
    sells: terms.sells,
    amount: terms.amount,
    first,
    used,
    better: first && used ? `${BigInt(used.receives) - BigInt(first.receives)}` : null,
    state: p.state as Comparison['state'],
  }
}
