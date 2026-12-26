import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import type { Store } from '@orbit/db'
import { parseUnits } from '@orbit/domain'
import { type News, ReadOnlyNetwork, type Watch, maySend } from '@orbit/mirror'
import type { MaySend, Observation, SendQuestion } from '@orbit/sdk'
import { shared } from './shared.ts'

/** One answer takes about 7 requests to free providers, where the search for the largest amount takes many times that. */
export const SEND_LIMITS = {
  sendsPerHour: 300,
  sendsPerMinute: 20,
  freshSendsPerHour: 600,
  /** So many are worked out at the same time, and so many more wait. That is less than a minute of work. */
  sendsAtOnce: 3,
  sendsWaiting: 9,
  /** An answer holds for 60 seconds, so whoever shares one still has most of them left. */
  sendMs: 15_000,
}
type Ask = (question: { from: string; to: string; amount: bigint; maxLossBps?: number }, news: News) => Promise<MaySend>
type Tools = {
  store: Store
  send?: Ask | undefined
  limits: typeof SEND_LIMITS
  refuse: (reply: FastifyReply, status: number, code: string, message: string) => unknown
  visitor: (request: FastifyRequest) => string
}
class TooMany extends Error {}

/**
 * It has its own small queue, and asks the watcher's provider last. Otherwise a burst of questions would make our looks late,
 * or that provider would turn us away.
 */
export function sender(watch: Watch, fetcher: typeof fetch): Ask {
  const [first, ...others] = watch.rpc
  const own = new ReadOnlyNetwork({ ...watch, rpc: [...others, first!] }, fetcher, 250, 3)
  return (question, news) => maySend(own, question, news)
}

/** Lets a few in at once, keeps a few waiting, and turns the rest away. */
function door(atOnce: number, most: number) {
  const waiting: (() => void)[] = []
  let inside = 0
  return async <T>(work: () => Promise<T>): Promise<T> => {
    if (inside < atOnce) inside++
    else if (waiting.length < most) await new Promise<void>(go => waiting.push(go))
    else throw new TooMany('too many people are asking at this moment, please try again in a few seconds')
    try {
      return await work()
    } finally {
      const next = waiting.shift()
      if (next) next()
      else inside--
    }
  }
}
const COIN = { type: 'string', enum: ['USDC', 'EURC', 'XLM'] } as const

export function sendRoutes(app: FastifyInstance, { store, send, limits, refuse, visitor }: Tools) {
  // Counted in memory for an hour, never saved.
  let [asked, worked, answers] = [new Map<string, number>(), 0, new Map<string, () => Promise<MaySend>>()]
  let justNow = new Map<string, number>()
  const timers = [
    setInterval(() => ([asked, worked, answers] = [new Map(), 0, new Map()]), 3_600_000).unref(),
    setInterval(() => (justNow = new Map()), 60_000).unref(),
  ]
  app.addHook('onClose', async () => timers.forEach(clearInterval))
  const oneOfFew = door(limits.sendsAtOnce, limits.sendsWaiting)

  app.get<{ Querystring: SendQuestion }>(
    '/v1/send',
    {
      schema: {
        summary:
          'May I send this amount this way, now? Answers go, wait or cannot tell, with the place, the path and the least to accept. Nothing is sent.',
        description:
          'Asks every place we know on the real network once. Only "go" is a yes, and only until validUntil. It is a quote and not a promise: put atLeast into the payment itself, and the network enforces it. maxLoss is in percent of a fair price, 0.5 if you leave it out and 3 at most. Aquarius has several pools for the same two coins. We ask one of them, so another may offer more.',
        querystring: {
          type: 'object',
          required: ['from', 'to', 'amount'],
          additionalProperties: false,
          properties: {
            from: COIN,
            to: COIN,
            amount: { type: 'string', pattern: '^[0-9]{1,10}(\\.[0-9]{1,7})?$' },
            maxLoss: { type: 'string', pattern: '^[0-3](\\.[0-9]{1,2})?$' },
          },
        },
      },
    },
    async (request, reply) => {
      if (!send) return refuse(reply, 503, 'BUSY', 'this is switched off here')
      const { from, to, amount: text, maxLoss } = request.query
      if (from === to) return refuse(reply, 400, 'NO_SUCH_ROUTE', `cannot go from ${from} to ${to}`)
      let amount: bigint
      try {
        amount = parseUnits(text, 7)
        if (!amount) throw new RangeError('zero')
      } catch {
        return refuse(reply, 400, 'BAD_AMOUNT', 'that is not an amount we can use')
      }
      const maxLossBps = maxLoss === undefined ? undefined : Number(parseUnits(maxLoss, 2))
      if (maxLossBps !== undefined && (maxLossBps < 1 || maxLossBps > 300))
        return refuse(reply, 400, 'BAD_LIMIT', 'maxLoss must be above 0 and at most 3 percent')
      const who = visitor(request)
      const [times, soon] = [(asked.get(who) ?? 0) + 1, (justNow.get(who) ?? 0) + 1]
      if (times > limits.sendsPerHour) return refuse(reply, 429, 'TOO_MANY_QUESTIONS', 'too many questions from here this hour')
      if (soon > limits.sendsPerMinute) return refuse(reply, 429, 'TOO_MANY_QUESTIONS', 'too many questions from here this minute')
      asked.set(who, times)
      justNow.set(who, soon)

      const key = `${from} ${to} ${amount} ${maxLossBps ?? ''}`
      if (!answers.has(key))
        answers.set(
          key,
          shared(limits.sendMs, () =>
            oneOfFew(async () => {
              if (worked >= limits.freshSendsPerHour) throw new TooMany('we have asked the network a lot this hour, please try again later')
              worked++
              return send({ from, to, amount, ...(maxLossBps ? { maxLossBps } : {}) }, await newsOf(store))
            }),
          ),
        )
      try {
        return await answers.get(key)!()
      } catch (error) {
        if (error instanceof TooMany) return refuse(reply, 503, 'BUSY', error.message)
        throw error
      }
    },
  )
}

/** What our watch knows, put the way the question needs it. Problems with the size of a way are no incidents, so they are not in here. */
export async function newsOf(store: Store): Promise<News> {
  const [newest] = await store.observations<Observation>('mainnet', 1)
  const open = await store.alerts.list({ open: true, network: 'mainnet', limit: 100 })
  const news: News = { look: newest?.body ?? null, everywhere: open.filter(a => !a.size).map(a => a.title), at: [] }
  for (const { size, title, detail } of open) {
    const { stoppedAt: venue, observation, route } = detail as { stoppedAt?: string; observation?: string; route?: string }
    // When only the whole trip lost too much, no single place is to blame.
    if (!size || !venue) continue
    const look = observation ? await store.observation<Observation>('mainnet', observation) : null
    const stop = look?.body.laps.find(l => l.route === route && l.amount === size)?.stops?.at(-1)
    news.at.push({ venue, coins: stop ? [stop.from, stop.to] : null, size: BigInt(size), title })
  }
  return news
}
