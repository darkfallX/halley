import type { FastifyInstance } from 'fastify'
import type { Store } from '@orbit/db'
import type { Operations, Ready } from '@orbit/sdk'
import { PUBLIC_ORBIT, orbitStatistics } from './long-way.ts'
import { mirrorOf, statusOf } from './status.ts'

type Tools = {
  store: Store
  everyMinutes: number | null
  orbitMinutes?: number | null
  watchSeconds?: number | null
  readyAccounts: () => number
  settingUp?: () => Ready['settingUp'] /** The account that pays for everything here, in units of 0.0000001 XLM. */
  funds?: () => Promise<{ account: string; xlm: string }>
}
/** After a month of laps, a week of them takes a second or more to add up, and everything else waits. So answers are shared. */
const KEEP_MS = 60_000
/** Any number of different start times could be asked for, so only a few are worked out in that time. */
const DIFFERENT = 3
const USUAL = '24 hours'
const LONGEST_DAYS = 60
/** Sent and unanswered for longer than this is a problem: a signed transaction is only good for one minute. */
const ANSWER_WITHIN = 300
/** Room for several days of laps, or for one more copy of the database. */
const LOW_DISK = 60 * 1024 * 1024

export function operationsRoutes(app: FastifyInstance, o: Tools) {
  const { store, everyMinutes } = o
  const began = Date.now()
  const watch = { ...o, watchSeconds: o.watchSeconds ?? null }

  // For an outside watchdog. If this whole program dies, nothing in here can say so, but the watchdog gets no answer.
  app.get(
    '/v1/ready',
    { schema: { summary: 'Is this copy doing its work? Answers 200, or 503 with the reasons. Made for an outside watchdog.' } },
    async (_request, reply) => {
      const [status, mirror, waiting, disk] = [await statusOf(o), await mirrorOf(watch), await store.longestWait(), await store.disk()]
      const up = (Date.now() - began) / 1_000
      const since = (at: string | undefined) => (at ? (Date.now() - Date.parse(at)) / 1_000 : Infinity)
      const problems: string[] = []
      if (status.settingUp?.problem) problems.push(`this copy cannot make its test pools yet: ${status.settingUp.problem}`)
      if (status.onHold) problems.push(`laps are on hold: ${status.onHold.why}`)
      if (everyMinutes && !status.settingUp) {
        const patience = 2 * everyMinutes * 60
        if (Math.min(up, since(status.laps[0]?.at)) > patience) problems.push('no public lap has begun for too long')
        if (Math.min(up, since(status.laps.find(l => l.how === 'home' || l.how === 'stopped')?.at)) > patience + 300)
          problems.push('no public lap has given a result for too long')
      }
      if (o.watchSeconds && !mirror.current && up > Math.max(3 * o.watchSeconds, 60))
        problems.push('we have lost sight of the real network')
      if (waiting !== null && waiting > ANSWER_WITHIN) problems.push('a transaction has had no answer for too long')
      if (disk && disk.free < LOW_DISK) problems.push('the disk is nearly full')
      const memory = { used: process.memoryUsage.rss(), most: process.resourceUsage().maxRSS * 1024 }
      const { user, system } = process.cpuUsage()
      const answer: Ready = {
        ready: !problems.length,
        problems,
        settingUp: status.settingUp,
        upSeconds: Math.floor(up),
        disk,
        memory,
        cpuSeconds: Math.round((user + system) / 1e6),
      }
      return reply.code(problems.length ? 503 : 200).send(answer)
    },
  )

  const answers = new Map<string, { at: number; answer: Promise<Operations> }>()
  app.get<{ Querystring: { hours?: string; from?: string } }>(
    '/v1/operations',
    {
      schema: {
        summary: 'How the laps have been running: due, home, failed, how long and what it cost. Failures are never left out.',
        querystring: {
          type: 'object',
          additionalProperties: false,
          properties: {
            hours: { type: 'string', pattern: '^[1-9][0-9]{0,3}$' },
            from: { type: 'string', format: 'date-time' },
          },
        },
      },
    },
    async ({ query }, reply) => {
      const from = query.from ? Date.parse(query.from) : Date.now() - Number(query.hours ?? 24) * 3_600_000
      const age = Date.now() - from
      if (age < 60_000 || age > LONGEST_DAYS * 86_400_000)
        return reply
          .code(400)
          .send({ code: 'BAD_WINDOW', message: `ask for the last minute at least, and the last ${LONGEST_DAYS} days at most` })
      const key = query.from ?? (query.hours ? `${query.hours} hours` : USUAL)
      for (const [name, { at }] of answers) if (Date.now() - at > KEEP_MS) answers.delete(name)
      if (!answers.has(key)) {
        if (key !== USUAL && answers.size >= DIFFERENT)
          return reply.code(503).send({ code: 'BUSY', message: 'too many different questions at once, please try again in a minute' })
        const answer = Promise.all([
          store.operations(new Date(from), everyMinutes),
          store.runsSince(PUBLIC_ORBIT, new Date(from)),
          o.funds?.().catch(() => null) ?? null,
        ]).then(([report, orbits, funds]) => ({
          ...report,
          orbits: orbitStatistics(orbits, from, Date.now(), o.orbitMinutes ?? null),
          upSeconds: Math.floor((Date.now() - began) / 1_000),
          readyAccounts: o.readyAccounts(),
          funds,
        }))
        answer.catch(() => answers.delete(key))
        answers.set(key, { at: Date.now(), answer })
      }
      return answers.get(key)!.answer
    },
  )
}
