import { type KeyObject, randomBytes, randomUUID } from 'node:crypto'
import { promisify } from 'node:util'
import { isIP } from 'node:net'
import { gzip } from 'node:zlib'
import swagger from '@fastify/swagger'
import Fastify, { type FastifyReply, type FastifyRequest } from 'fastify'
import type { Allow } from '@orbit/alerts'
import { Conflict, LimitReached, type Store } from '@orbit/db'
import { formatUnits, parseUnits } from '@orbit/domain'
import {
  CHANNEL_CODE,
  JOURNEYS,
  LOOK_ONCE,
  LOOK_ON_TAB,
  type Looks,
  type PaidReports,
  REPORT_PRICE,
  USDC,
  WAIT,
  infoOf as journeyInfo,
} from '@orbit/journeys'
import { SCENARIOS, infoOf } from '@orbit/lab'
import { LEGS } from '@orbit/full-orbit'
import { evidenceRoutes } from './evidence.ts'
import { Recorded } from './recorded.ts'
import { lossesPicture } from './picture.ts'
import { shared } from './shared.ts'
import { isPage, siteRoutes } from './site.ts'
import { planRoutes } from './plans.ts'
import { PUBLIC_ORBIT } from './long-way.ts'
import { operationsRoutes } from './operations.ts'
import { SEND_LIMITS, sendRoutes } from './send.ts'
import { mirrorOf, statusOf, view } from './status.ts'
import { type AccountCheck, AskedTooMuch, NoSuchAccount, type SwapWatch, whoIs } from '@orbit/mirror'
import { alertRoutes } from './alerts.ts'
import type { Marker } from './marks.ts'
import { type Turns, roundRoutes } from './rounds.ts'
import type { Shelf } from './shelf.ts'
import { type Manifest, R01_STEPS } from '@orbit/routes'
import { NAMES, type Name, type Replay, type Sealed, load, replay, scenarios } from '@orbit/history'
import { type Question, NoAnswer } from '@orbit/market'
import { Refused } from '@orbit/stellar'
import {
  type Crossing,
  type AccountSwaps,
  type CapacityQuestion,
  type CapacityReport,
  type Experiment,
  type ExperimentReport,
  FINISHED,
  type Observation,
  type RouteHistory,
  type RunEvent,
  type SavedLook,
  type Status,
} from '@orbit/sdk'

export { PUBLIC_LAP } from './status.ts'
export type ServerOptions = {
  store: Store
  /** Null while a new copy is still making its own test pools. */
  addresses: () => Manifest | null
  settingUp?: () => Status['settingUp']
  /** Called when there is a new lap or experiment to run. */
  wake: () => void
  readyAccounts: () => number
  everyMinutes: number | null
  /** Minutes between Full Orbits that fly by themselves. */
  orbitMinutes?: number | null
  /** How often the watcher looks at the real network. */
  watchSeconds?: number | null
  /** Reads other people's real swaps. Null when this copy does not watch the real network. */
  swaps?: SwapWatch | null
  /** Our prices, marked by those swaps. */
  marks?: () => Pick<Marker, 'report' | 'price'> | null
  /** Reads the swaps of one account when somebody asks. Null when this copy does not watch the real network. */
  accounts?: Pick<AccountCheck, 'look'> | null
  /** What pays for everything here, for the running report. */
  funds?: () => Promise<{ account: string; xlm: string }>
  /** Works out how much can go one way. Reads only. */
  measure?: (network: 'mainnet' | 'testnet', from: string, to: string, question: Question, maxLossBps?: number) => Promise<CapacityReport>
  /** Answers whether one amount may go one way now. Reads only. */
  send?: Parameters<typeof sendRoutes>[1]['send']
  /** What we sell to programs, for test money. */
  shop?: { looks: Looks; reports: PaidReports }
  /** Private copies that visitors may break in secret. Null while a new copy of Halley is still setting up. */
  shelf?: () => Shelf | null
  /** Lets people hear about it when something stops. `allow` is for trying it out on one computer. */
  alerts?: { key: KeyObject; allow?: Allow }
  limits?: Partial<typeof LIMITS>
  /** The folder with the built website. */
  site?: string
  /** The folder with the signed files that came with this copy. */
  evidence?: string
  /** Where receipts are stamped, and the key that signs them. Null while that is not known. */
  notary?: () => { contract: string; signer: string } | null
  /** Set only behind a proxy we control. Otherwise visitors could fake their address. */
  trustProxy?: boolean
  /** The header in which that proxy writes the visitor's own address. */
  visitorHeader?: string | null
  /** The commit this server was built from, if whoever runs it said so. */
  commit?: string | null
}
export type Limits = typeof LIMITS
const LIMITS = {
  lapsPerSession: 5,
  sessionMinutes: 60,
  sessionsPerHour: 20,
  waiting: 20,
  lapsPerDay: 2_000,
  journeysWaiting: 5,
  journeysPerDay: 150,
  plansWaiting: 8,
  plansPerDay: 300,
  orbitsWaiting: 3,
  orbitsPerDay: 40,
  subscribersMost: 200,
  subscriptionsPerHour: 10,
  approvalSeconds: 120,
  roundsPerHour: 20, // people in one office share an address
  roundsOpen: 3,
  roundsPerDay: 400,
  experimentsWaiting: 5,
  experimentsPerDay: 200,
  questionsPerHour: 60,
  accountsPerHour: 40,
  accountsAtOnce: 6,
  /** For all visitors together: Stellar's public server also has to answer our own watcher. */ accountsInAll: 300,
  purchasesPerHour: 300,
  freshAnswersPerHour: 40,
  ...SEND_LIMITS,
  answerSeconds: 60,
  /** An account is not read again within this time. */ accountMs: 60_000,
  streams: 500,
  streamsPerVisitor: 50,
  /** How long visitors share one answer. */ statusMs: 1_000,
  mirrorMs: 5_000,
  routesMs: 10_000,
  roundsMs: 2_000,
}
/** Browsers must not guess what a file is, and must not tell others which page a visitor came from. */
const SAFE = { 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer' }
/** A page on any other website may read what is public and ask how much can go. Starting something takes our own page or a program. */
const OPEN = { 'access-control-allow-origin': '*' }
const ASK = '/v1/capacity'
const isOpen = ({ method, url }: FastifyRequest) => (method === 'GET' || method === 'HEAD' ? url.startsWith('/v1/') : url === ASK)
/** One household has a whole range of IPv6 addresses, so the range counts as one visitor. */
export const visitorOf = (ip: string) =>
  ip.includes(':') && !ip.startsWith('::ffff:') ? `${ip.split('::')[0]!.split(':').slice(0, 4).join(':')}::/64` : ip
/** Who is asking? A header that holds no address is not believed. */
const whoAsks =
  (header: string | null | undefined) =>
  ({ headers, ip }: Pick<FastifyRequest, 'headers' | 'ip'>) => {
    const written = header ? headers[header] : undefined
    return visitorOf(typeof written === 'string' && isIP(written) ? written : ip)
  }
const MAX_UNITS = 1_000n * 10_000_000n
export const ID = { type: 'object', required: ['id'], properties: { id: { type: 'string', format: 'uuid' } } } as const

const VERSION = '1.8.1'

export async function buildServer(o: ServerOptions) {
  const { store } = o
  const limits = { ...LIMITS, ...o.limits }
  const visitor = whoAsks(o.visitorHeader)
  // Without a time limit, a visitor could hold a connection open for ever by sending a request very slowly.
  const app = Fastify({
    trustProxy: o.trustProxy ?? false,
    bodyLimit: 4_096,
    requestTimeout: 30_000,
    forceCloseConnections: true,
    ajv: { customOptions: { removeAdditional: false, coerceTypes: false } },
  })
  await app.register(swagger, {
    openapi: {
      info: {
        title: 'Halley',
        version: VERSION,
        description: 'One dollar, in permanent orbit around Stellar. If it stops, you know exactly where. Test network only.',
      },
    },
  })

  app.addHook('onRequest', async (request, reply) => void reply.headers(isOpen(request) ? { ...SAFE, ...OPEN } : SAFE))
  // Before a page on another website sends its question, the browser asks us whether it may.
  app.options(ASK, { schema: { hide: true } }, async (_request, reply) =>
    reply
      .code(204)
      .headers({
        'access-control-allow-methods': 'POST',
        'access-control-allow-headers': 'content-type',
        'access-control-max-age': '86400',
      })
      .send(),
  )
  // The website's files were made small when it was built. Long answers are made small here.
  app.addHook('onSend', async (request, reply, payload) => {
    if (typeof payload !== 'string' || payload.length < 4_096 || !/\bgzip\b/.test(String(request.headers['accept-encoding'])))
      return payload
    reply.header('content-encoding', 'gzip').header('vary', 'accept-encoding').removeHeader('content-length')
    return promisify(gzip)(payload)
  })
  const refuse = (reply: FastifyReply, status: number, code: string, message: string) => reply.code(status).send({ code, message })
  app.setErrorHandler((error: Error & { statusCode?: number; validation?: unknown }, _request, reply) => {
    if (error instanceof Conflict) return refuse(reply, 409, error.code, error.message)
    if (error instanceof LimitReached) return refuse(reply, 429, 'SESSION_USED_UP', error.message)
    if (error.statusCode && error.statusCode < 500)
      return refuse(reply, error.statusCode, error.validation ? 'BAD_REQUEST' : 'REFUSED', error.message)
    console.error(error)
    return refuse(reply, 500, 'INTERNAL', 'something went wrong on our side')
  })
  const page = o.site ? await siteRoutes(app, o.site) : null
  app.setNotFoundHandler(async (request, reply) => {
    const looks = page && ['GET', 'HEAD'].includes(request.method) && !request.url.startsWith('/v1')
    // Programs follow links too, and do not say that they want a page. Only a browser gets one that says it is lost.
    if (looks && isPage(request.url)) return page(request, reply)
    if (looks && request.headers.accept?.includes('text/html')) return page(request, reply, 404)
    return refuse(reply, 404, 'NOT_FOUND', 'there is nothing here')
  })

  const sessionOf = async (header = '') => {
    const token = /^Bearer (\S+)$/.exec(header)?.[1]
    return token ? store.session(token) : null
  }

  // Addresses are only counted in memory for an hour, never saved.
  let visits = new Map<string, number>()
  let questions = new Map<string, number>()
  let purchases = new Map<string, number>()
  let accountsRead = new Map<string, number>()
  let played = new Map<string, number>()
  let measured = 0
  const measuring = new Map<string, Promise<{ id: string; digest: string; report: CapacityReport }>>()
  const forget = setInterval(
    () => ([visits, questions, purchases, accountsRead, played, measured] = [new Map(), new Map(), new Map(), new Map(), new Map(), 0]),
    3_600_000,
  ).unref()
  app.addHook('onClose', async () => clearInterval(forget))

  app.get('/v1/openapi.json', { schema: { hide: true } }, async () => app.swagger())

  app.get(
    '/v1/status',
    { schema: { summary: 'Is the dollar home, travelling or stopped?' } },
    shared(limits.statusMs, () => statusOf(o)),
  )
  app.get('/v1/version', { schema: { summary: 'Which code runs here: its version, and its commit on GitHub' } }, async () => ({
    version: VERSION,
    commit: o.commit ?? null,
  }))
  app.get(
    '/v1/addresses',
    { schema: { summary: 'The contracts this copy uses on the test network, and the key it signs receipts with' } },
    (_request, reply) => {
      return o.addresses() ?? refuse(reply, 503, 'SETTING_UP', 'this copy is still making its own test pools')
    },
  )
  const mirror = shared(limits.mirrorMs, () => mirrorOf(o))
  app.get('/v1/mirror', { schema: { summary: 'What would happen to a real dollar right now? Read-only: nothing is ever sent.' } }, mirror)
  app.get(
    '/v1/losses.svg',
    { schema: { summary: 'A picture for a README: what $1,000 would lose right now on each way into euros' } },
    // Whoever shows it keeps no old one: GitHub asks again when we say so.
    async (_request, reply) =>
      reply
        .type('image/svg+xml')
        .header('cache-control', 'no-cache, max-age=0')
        .send(lossesPicture(await mirror())),
  )
  const swaps = shared(limits.mirrorMs, async () => o.swaps?.report() ?? null)
  app.get(
    '/v1/swaps',
    { schema: { summary: 'Seven days of real swaps on Soroswap and Aquarius, next to what the same money was worth. They are not ours.' } },
    async (_request, reply) => (await swaps()) ?? refuse(reply, 503, 'NOT_WATCHING', 'this copy does not watch the real network'),
  )
  const marks = shared(limits.mirrorMs, async () => o.marks?.()?.report() ?? null)
  app.get(
    '/v1/marks',
    {
      schema: {
        summary:
          "Halley's prices, each written on Stellar's test network before the swaps it is held against, and how every real swap marked them: right, wrong and missed",
      },
    },
    async (_request, reply) => (await marks()) ?? refuse(reply, 503, 'NOT_WATCHING', 'this copy does not watch the real network'),
  )
  const price = shared(5_000, async () => o.marks?.()?.price() ?? null)
  app.get(
    '/v1/price',
    {
      schema: {
        summary:
          "Halley's newest price for USDC, EURC and XLM, outside and on Stellar's own exchange, as it stands on Stellar's test network. For raising a swap's least",
      },
    },
    async (_request, reply) =>
      (await price()) ?? refuse(reply, 503, 'NO_PRICE', 'there is no fresh price right now, please try again in a minute'),
  )
  const accountsKept = new Map<string, Promise<AccountSwaps>>()
  let accountsNow = 0
  app.get<{ Params: { who: string } }>(
    '/v1/accounts/:who/swaps',
    {
      schema: {
        summary:
          'What one account on the real network swapped in the last 90 days, and what it lost. Ask by account, or by the transaction of one of its swaps. Read-only.',
        params: { type: 'object', required: ['who'], properties: { who: { type: 'string', maxLength: 100 } } },
      },
    },
    async (request, reply) => {
      if (!o.accounts) return refuse(reply, 503, 'NOT_WATCHING', 'this copy does not watch the real network')
      const who = whoIs(request.params.who)
      if (!who) return refuse(reply, 400, 'BAD_ACCOUNT', 'that is not a Stellar account or transaction')
      const key = 'account' in who ? who.account : who.tx
      let work = accountsKept.get(key)
      if (!work) {
        const read = (accountsRead.get(visitor(request)) ?? 0) + 1
        if (read > limits.accountsPerHour) return refuse(reply, 429, 'TOO_MANY_QUESTIONS', 'too many questions from here this hour')
        const all = [...accountsRead.values()].reduce((sum, n) => sum + n, 0)
        if (accountsNow >= limits.accountsAtOnce || all >= limits.accountsInAll)
          return refuse(reply, 503, 'BUSY', 'many people are asking right now, please try again later')
        accountsRead.set(visitor(request), read)
        accountsNow++
        work = o.accounts.look(who).finally(() => accountsNow--)
        accountsKept.set(key, work)
        const forget = () => accountsKept.delete(key)
        work.then(() => setTimeout(forget, limits.accountMs).unref(), forget)
      }
      try {
        return await work
      } catch (error) {
        if (error instanceof NoSuchAccount) return refuse(reply, 404, 'NO_SUCH_ACCOUNT', error.message)
        if (error instanceof AskedTooMuch) return refuse(reply, 503, 'BUSY', error.message)
        if (error instanceof NoAnswer) return refuse(reply, 503, 'NO_ANSWER', 'we could not reach the network, so we cannot tell')
        throw error
      }
    },
  )
  app.get<{ Params: { digest: string } }>(
    '/v1/mirror/looks/:digest',
    {
      schema: {
        summary: 'One look at the real network, by its digest. Whole for a day, and for good when an incident points to it.',
        params: { type: 'object', required: ['digest'], properties: { digest: { type: 'string', pattern: '^[0-9a-f]{64}$' } } },
      },
    },
    async ({ params: { digest } }, reply) => {
      const found = await store.observation<Observation>('mainnet', digest)
      if (!found) return refuse(reply, 404, 'NO_SUCH_LOOK', 'there is no such look')
      return { digest, whole: found.whole, look: found.body } satisfies SavedLook
    },
  )

  app.post<{ Body: CapacityQuestion }>(
    ASK,
    {
      schema: {
        summary: 'How much can safely go from one coin to another, or round and home? Nothing is sent, and no account is checked.',
        body: {
          type: 'object',
          required: ['network', 'from', 'to'],
          additionalProperties: false,
          properties: {
            network: { type: 'string', enum: ['mainnet', 'testnet'] },
            from: { type: 'string', enum: ['USDC', 'EURC', 'XLM', 'ODUSD', 'ODEUR'] },
            to: { type: 'string', enum: ['USDC', 'EURC', 'XLM', 'ODUSD', 'ODEUR'] },
            ...Object.fromEntries(
              ['amount', 'receive', 'atLeast'].map(name => [name, { type: 'string', pattern: '^[0-9]{1,10}(\\.[0-9]{1,7})?$' }]),
            ),
            maxLossBps: { type: 'integer', minimum: 1, maximum: 300 },
          },
        },
      },
    },
    async (request, reply) => {
      if (!o.measure) return refuse(reply, 503, 'BUSY', 'this is switched off here')
      const asked = (questions.get(visitor(request)) ?? 0) + 1
      if (asked > limits.questionsPerHour) return refuse(reply, 429, 'TOO_MANY_QUESTIONS', 'too many questions from here this hour')
      questions.set(visitor(request), asked)
      const { network, from, to, maxLossBps, ...amounts } = request.body
      let question: Question
      try {
        question = Object.fromEntries(Object.entries(amounts).map(([name, text]) => [name, parseUnits(text, 7)]))
        if (Object.values(question).some(n => n === 0n)) throw new RangeError('zero')
      } catch {
        return refuse(reply, 400, 'BAD_AMOUNT', 'that is not an amount we can use')
      }
      if (question.atLeast && !question.amount) return refuse(reply, 400, 'BAD_AMOUNT', 'a minimum needs an amount to go with it')
      if (network === 'testnet' && !o.addresses())
        return refuse(reply, 503, 'SETTING_UP', 'this copy is still making its own test pools. Try again in a minute')
      const key = JSON.stringify([
        network,
        from,
        to,
        maxLossBps ?? null,
        amounts.amount ?? null,
        amounts.receive ?? null,
        amounts.atLeast ?? null,
      ])
      const recent = await store.recentCapacity<CapacityReport>(key, limits.answerSeconds)
      if (recent) return { id: recent.id, digest: recent.digest, report: recent.body }
      // The same question asked twice at once is worked out once.
      let work = measuring.get(key)
      if (!work) {
        if (measured >= limits.freshAnswersPerHour)
          return refuse(reply, 503, 'BUSY', 'we have asked the network a lot this hour, please try again later')
        measured++
        work = (async () => {
          const report = await o.measure!(network, from, to, question, maxLossBps)
          const id = randomUUID()
          return { id, digest: await store.saveCapacity(id, key, report), report }
        })().finally(() => measuring.delete(key))
        measuring.set(key, work)
      }
      try {
        return await work
      } catch (error) {
        if (error instanceof RangeError) return refuse(reply, 400, 'NO_SUCH_ROUTE', error.message)
        if (error instanceof NoAnswer) return refuse(reply, 503, 'NO_ANSWER', 'we could not reach the network, so we cannot tell')
        throw error
      }
    },
  )

  app.get<{ Params: { id: string } }>(
    '/v1/capacity/:id',
    { schema: { summary: 'An answer given earlier', params: ID } },
    async (request, reply) => {
      const found = await store.capacity<CapacityReport>(request.params.id)
      return found
        ? { id: found.id, digest: found.digest, report: found.body }
        : refuse(reply, 404, 'NO_SUCH_ANSWER', 'there is no such answer')
    },
  )

  // The records never change while we run, so each is read once and each question about one is worked out once.
  const records = new Map<Name, Promise<Sealed>>()
  const record = (name: Name) => records.get(name) ?? (records.set(name, load(name)), records.get(name)!)
  const replays = new Map<string, Promise<Replay>>()
  const DATASET = { type: 'string', enum: NAMES }

  app.get('/v1/datasets', { schema: { summary: 'The recorded incidents, where they came from and what they leave out' } }, async () => ({
    datasets: await Promise.all(
      NAMES.map(async name => {
        const { digest, data } = await record(name)
        return {
          name,
          title: data.title,
          digest,
          source: data.source,
          coverage: data.coverage,
          notes: data.notes,
          facts: data.facts.length,
          losses: data.losses.length,
          ledgers: { first: data.ledgers[0]![0], last: data.ledgers.at(-1)![0], count: data.ledgers.length },
        }
      }),
    ),
  }))

  app.get<{ Params: { name: Name } }>(
    '/v1/datasets/:name',
    {
      schema: {
        summary: 'One whole record, so that you can check it or replay it yourself',
        params: { type: 'object', required: ['name'], properties: { name: DATASET } },
      },
    },
    request => record(request.params.name),
  )

  app.post<{ Body: { dataset: Name; delay?: number } }>(
    '/v1/replays',
    {
      schema: {
        summary:
          'Plays an incident back and says what each rule would have said, and when. The same question always gives the same answer.',
        body: {
          type: 'object',
          required: ['dataset'],
          additionalProperties: false,
          properties: { dataset: DATASET, delay: { type: 'integer', enum: [0, 5, 30, 60, 300], default: 5 } },
        },
      },
    },
    async request => {
      const { dataset, delay = 5 } = request.body
      const sealed = await record(dataset)
      const key = `${dataset} ${delay}`
      if (!replays.has(key)) replays.set(key, replay(sealed, { delay }))
      return {
        replay: await replays.get(key),
        scenarios: scenarios(sealed),
        losses: sealed.data.losses.map(({ at, what, usdc, xlm }) => ({ at, what, usdc, xlm })),
      }
    },
  )

  app.post(
    '/v1/sessions',
    { schema: { summary: 'Get a short-lived pass to start laps. No account or wallet.' } },
    async (request, reply) => {
      const seen = (visits.get(visitor(request)) ?? 0) + 1
      if (seen > limits.sessionsPerHour) return refuse(reply, 429, 'TOO_MANY_SESSIONS', 'too many sessions from here this hour')
      visits.set(visitor(request), seen)
      const token = randomBytes(24).toString('base64url')
      await store.createSession(randomUUID(), token, limits.lapsPerSession, limits.sessionMinutes)
      return reply.code(201).send({ token, laps: limits.lapsPerSession, minutes: limits.sessionMinutes })
    },
  )

  // Each request here can make us ask the network or the payment service, so they are counted too.
  const maySell = (request: FastifyRequest, reply: FastifyReply) => {
    if (!o.shop) return void refuse(reply, 503, 'BUSY', 'the shop is closed here')
    const seen = (purchases.get(visitor(request)) ?? 0) + 1
    purchases.set(visitor(request), seen)
    return seen > limits.purchasesPerHour
      ? void refuse(reply, 429, 'TOO_MANY_PURCHASES', 'too many requests to the shop from here this hour')
      : o.shop
  }
  app.get('/v1/paid', { schema: { summary: 'What programs can buy here with test USDC, and how' } }, async (_request, reply) => {
    if (!o.shop) return refuse(reply, 503, 'BUSY', 'the shop is closed here')
    const { payTo } = o.shop.reports.terms
    const price = (atoms: bigint) => formatUnits(atoms, 7)
    return {
      network: 'stellar:testnet',
      coin: USDC.contract,
      paidTo: payTo,
      sells: [
        { what: 'A signed capacity report', at: 'POST /v1/paid/reports', with: 'x402', price: price(REPORT_PRICE) },
        { what: 'One live look at the real network', at: 'GET /v1/paid/looks', with: 'MPP charge', price: price(LOOK_ONCE) },
        {
          what: 'Live looks on a tab',
          at: 'GET /v1/paid/looks/{channel}',
          with: 'MPP channel',
          price: price(LOOK_ON_TAB),
          channel: { code: CHANNEL_CODE, to: payTo, leastWaitInLedgers: WAIT },
        },
      ],
    }
  })
  app.post<{ Body: { order: string; report: string } }>(
    '/v1/paid/reports',
    {
      schema: {
        summary:
          'Buy a signed copy of a capacity report over x402. Choose your own order number, and ask again with it if an answer gets lost: it is charged once.',
        body: {
          type: 'object',
          required: ['order', 'report'],
          additionalProperties: false,
          properties: { order: { type: 'string', format: 'uuid' }, report: { type: 'string', format: 'uuid' } },
        },
      },
    },
    async (request, reply) => {
      const shop = maySell(request, reply)
      if (!shop) return reply
      const { status, headers, body } = await shop.reports.sell({
        ...request.body,
        url: `${request.protocol}://${request.host}${request.url}`,
        payment: request.headers['payment-signature'] as string | undefined,
      })
      return reply.code(status).headers(headers).send(body)
    },
  )
  /** The payment library speaks the web's own request and response. */
  const sell = async (request: FastifyRequest, reply: FastifyReply, work: (looks: Looks, asked: Request) => Promise<Response | null>) => {
    const shop = maySell(request, reply)
    if (!shop) return reply
    try {
      const { authorization } = request.headers
      const answer = await work(
        shop.looks,
        new Request(`${request.protocol}://${request.host}${request.url}`, authorization ? { headers: { authorization } } : {}),
      )
      if (!answer) return refuse(reply, 503, 'NOTHING_TO_SELL', 'there is no live look right now, and nothing was charged')
      return reply
        .code(answer.status)
        .headers(Object.fromEntries(answer.headers))
        .send(await answer.text())
    } catch (error) {
      if (error instanceof Refused) return refuse(reply, 400, 'NOT_OUR_CHANNEL', error.message)
      throw error
    }
  }
  app.get('/v1/paid/looks', { schema: { summary: 'Buy one live look at the real network over MPP' } }, (request, reply) =>
    sell(request, reply, (looks, asked) => looks.once(asked)),
  )
  const CHANNEL = { type: 'object', required: ['channel'], properties: { channel: { type: 'string', pattern: '^C[A-Z2-7]{55}$' } } }
  app.get<{ Params: { channel: string } }>(
    '/v1/paid/looks/:channel',
    { schema: { summary: 'Take one live look on your own tab, a Stellar payment channel', params: CHANNEL } },
    (request, reply) => sell(request, reply, (looks, asked) => looks.onTab(asked, request.params.channel)),
  )
  app.get<{ Params: { channel: string } }>(
    '/v1/paid/tabs/:channel',
    { schema: { summary: 'What has been promised on a tab, and whether it is closed', params: CHANNEL } },
    async (request, reply) => (o.shop ? o.shop.looks.state(request.params.channel) : refuse(reply, 503, 'BUSY', 'the shop is closed here')),
  )

  app.get(
    '/v1/routes',
    { schema: { summary: 'How every route has done lately, whoever ran it' } },
    shared(limits.routesMs, async () => {
      const ran = await store.history(20)
      const names = [['R01', 'One lap through our own pools'], ...JOURNEYS.map(j => [j.id, j.name]), ['R10', 'Full Orbit']]
      return {
        routes: names.map(([route, name]) => {
          const runs = ran.filter(r => r.route === route)
          const good = runs.filter(r => r.state === 'COMPLETED')
          const times = good.flatMap(r => r.seconds ?? []).sort((a, b) => a - b)
          return {
            route,
            name,
            tried: runs.length,
            completed: good.length,
            seconds: times[Math.floor(times.length / 2)] ?? null,
            lastCompleted: good[0]?.created_at.toISOString() ?? null,
            runs: runs.map(r => ({ id: r.id, state: r.state, at: r.created_at.toISOString(), seconds: r.seconds })),
          } as RouteHistory
        }),
      }
    }),
  )

  const journeys = JOURNEYS.map(j => j.id)
  app.get('/v1/journeys', { schema: { summary: 'The trips through real apps, step by step' } }, async () => ({
    journeys: JOURNEYS.map(journeyInfo),
  }))

  app.get(
    '/v1/crossings',
    { schema: { summary: 'Every dollar that crossed to another network, and whether it has arrived' } },
    async () => ({
      crossings: (await store.crossings('all'))
        .toReversed()
        .slice(0, 100)
        .map(
          c =>
            ({
              run: c.run_id,
              direction: c.direction,
              amount: formatUnits(BigInt(c.amount), 7),
              recipient: c.recipient,
              state: c.state,
              left: c.source_tx,
              arrived: c.delivered_tx,
              at: c.created_at.toISOString(),
            }) satisfies Crossing,
        ),
    }),
  )

  app.post<{ Body: { route: string; amount?: string } }>(
    '/v1/runs',
    {
      schema: {
        summary:
          'Send a test dollar round (R01), through one real app (R02 to R09), or through all of them (R10). Repeating the same Idempotency-Key gives back the same lap.',
        headers: {
          type: 'object',
          required: ['idempotency-key'],
          properties: { 'idempotency-key': { type: 'string', minLength: 8, maxLength: 100 } },
        },
        body: {
          type: 'object',
          required: ['route'],
          additionalProperties: false,
          properties: {
            route: { type: 'string', enum: ['R01', ...journeys, 'R10'] },
            amount: { type: 'string', pattern: '^[0-9]{1,4}(\\.[0-9]{1,7})?$' },
          },
        },
      },
    },
    async (request, reply) => {
      const session = await sessionOf(request.headers.authorization)
      if (!session) return refuse(reply, 401, 'NO_SESSION', 'start a session first')
      const { route } = request.body
      const start = async (params: Record<string, string>, steps: string[]) => {
        const made = await store.createRun(
          randomUUID(),
          { network: 'testnet', actor: session.id, idempotencyKey: request.headers['idempotency-key'] as string, route, params, steps },
          session.id,
        )
        o.wake()
        return reply.code(made.created ? 202 : 200).send(made)
      }
      if (route === 'R10') {
        if (request.body.amount) return refuse(reply, 400, 'BAD_AMOUNT', 'a Full Orbit always starts with one dollar')
        if (
          (await store.runsWaiting(['R10'])) >= limits.orbitsWaiting ||
          (await store.runsToday(['R10'], PUBLIC_ORBIT)) >= limits.orbitsPerDay
        )
          return refuse(reply, 503, 'BUSY', 'too many Full Orbits are waiting, please try again later')
        return start(
          {},
          LEGS.map(l => l.id),
        )
      }
      const journey = JOURNEYS.find(j => j.id === route)
      if (journey) {
        if (request.body.amount) return refuse(reply, 400, 'BAD_AMOUNT', 'this trip has its own fixed amounts')
        if ((await store.runsWaiting(journeys)) >= limits.journeysWaiting || (await store.runsToday(journeys)) >= limits.journeysPerDay)
          return refuse(reply, 503, 'BUSY', 'too many trips are waiting, please try again later')
        return start(
          {},
          journey.steps.map(s => s.name),
        )
      }
      if (await store.held('R01'))
        return refuse(reply, 503, 'ON_HOLD', 'money did not add up in an earlier lap, so no lap leaves until a person has looked')
      let atoms: bigint
      try {
        atoms = parseUnits(request.body.amount ?? '1', 7)
      } catch {
        return refuse(reply, 400, 'BAD_AMOUNT', 'that is not an amount we can use')
      }
      if (atoms < 10_000n || atoms > MAX_UNITS) return refuse(reply, 400, 'BAD_AMOUNT', 'choose an amount from 0.001 to 1000')
      if ((await store.runsWaiting(['R01'])) >= limits.waiting || (await store.runsToday(['R01'])) >= limits.lapsPerDay)
        return refuse(reply, 503, 'BUSY', 'too many laps are waiting, please try again soon')
      return start({ atoms: atoms.toString() }, R01_STEPS)
    },
  )

  app.get('/v1/scenarios', { schema: { summary: 'The things we can break on purpose, and what should happen each time' } }, async () => ({
    scenarios: SCENARIOS.map(infoOf),
  }))

  app.post<{ Body: { scenario: string } }>(
    '/v1/experiments',
    {
      schema: {
        summary:
          'Break something on purpose, on test contracts made just for this. Takes a few minutes. Repeating the same Idempotency-Key gives back the same experiment.',
        headers: {
          type: 'object',
          required: ['idempotency-key'],
          properties: { 'idempotency-key': { type: 'string', minLength: 8, maxLength: 100 } },
        },
        body: {
          type: 'object',
          required: ['scenario'],
          additionalProperties: false,
          properties: { scenario: { type: 'string', enum: SCENARIOS.map(s => s.id) } },
        },
      },
    },
    async (request, reply) => {
      const session = await sessionOf(request.headers.authorization)
      if (!session) return refuse(reply, 401, 'NO_SESSION', 'start a session first')
      const { waiting, today } = await store.experimentCounts()
      if (waiting >= limits.experimentsWaiting || today >= limits.experimentsPerDay)
        return refuse(reply, 503, 'BUSY', 'too many experiments are waiting, please try again later')
      const made = await store.createExperiment(
        randomUUID(),
        session.id,
        request.headers['idempotency-key'] as string,
        request.body.scenario,
      )
      o.wake()
      return reply.code(made.created ? 202 : 200).send(made)
    },
  )

  const recorded = o.evidence ? new Recorded(o.evidence) : undefined
  app.get<{ Params: { id: string } }>(
    '/v1/experiments/:id',
    { schema: { summary: 'What has happened so far, and what it showed', params: ID } },
    async (request, reply) => {
      const found = await store.experiment(request.params.id)
      if (!found) {
        // One whose signed files came with this copy is as good as one that ran here.
        const kept = await recorded?.find(request.params.id)
        if (kept?.about.kind !== 'experiment') return refuse(reply, 404, 'NO_SUCH_EXPERIMENT', 'there is no such experiment')
        const report = JSON.parse(kept.files['experiment.json']!) as ExperimentReport
        const { scenario, state, startedAt, timeline } = report
        return { id: request.params.id, scenario, state, createdAt: startedAt, timeline, report } as Experiment
      }
      const { id, scenario, state, created_at, timeline, report } = found
      return { id, scenario, state, createdAt: created_at.toISOString(), timeline, report } as Experiment
    },
  )

  app.get<{ Params: { id: string } }>(
    '/v1/experiments/:id/evidence',
    { schema: { summary: 'The signed files of a finished experiment', params: ID } },
    async (request, reply) => {
      return (await store.experiment(request.params.id))?.bundle ?? refuse(reply, 404, 'NO_EVIDENCE', 'this experiment has no evidence yet')
    },
  )

  if (o.alerts) alertRoutes(app, { ...o.alerts, store, limits, refuse, sessionOf, visitor })
  sendRoutes(app, { store, send: o.send, limits, refuse, visitor })
  operationsRoutes(app, o)
  evidenceRoutes(app, store, refuse, recorded, o.notary)
  planRoutes(app, { store, limits, refuse, sessionOf, record, wake: o.wake })
  const player = (request: FastifyRequest, ours: boolean) => `${visitor(request)}${ours ? ' testing' : ''}`
  const turnsOf = (who: string) => played.get(who) ?? 0
  const turns: Turns = {
    left: (...who) => limits.roundsPerHour - turnsOf(player(...who)),
    use: (...who) => void played.set(player(...who), turnsOf(player(...who)) + 1),
    giveBack: (...who) => void played.set(player(...who), Math.max(0, turnsOf(player(...who)) - 1)),
  }
  roundRoutes(app, { store, shelf: o.shelf ?? (() => null), limits, refuse, turns })

  app.get<{ Params: { id: string } }>(
    '/v1/runs/:id',
    { schema: { summary: 'Where one lap is now', params: ID } },
    async (request, reply) => {
      const run = await store.run(request.params.id)
      return run ? view(run, run.steps) : refuse(reply, 404, 'NO_SUCH_RUN', 'there is no such lap')
    },
  )

  app.post<{ Params: { id: string } }>(
    '/v1/runs/:id/cancel',
    {
      schema: {
        summary: 'Stop your own lap or trip before it starts. A Full Orbit starts nothing more, and finishes what is on its way.',
        params: ID,
      },
    },
    async (request, reply) => {
      const session = await sessionOf(request.headers.authorization)
      if (!session) return refuse(reply, 401, 'NO_SESSION', 'start a session first')
      const what = await store.cancelRun(request.params.id, session.id)
      return what
        ? { cancelled: what }
        : refuse(reply, 409, 'TOO_LATE', 'this is not yours, or it is already on its way, and a dollar is never dropped half way')
    },
  )

  app.get<{ Params: { id: string } }>(
    '/v1/runs/:id/receipt',
    { schema: { summary: 'The signed receipt, as a set of files', params: ID } },
    async (request, reply) => {
      return (await store.bundle(request.params.id)) ?? refuse(reply, 404, 'NO_RECEIPT', 'this lap has no receipt yet')
    },
  )

  const watching = new Map<string, number>()
  app.get<{ Params: { id: string } }>(
    '/v1/runs/:id/events',
    { schema: { summary: 'Live events. Send Last-Event-ID to continue where you left off.', params: ID } },
    async (request, reply) => {
      const { id } = request.params
      if (!(await store.run(id))) return refuse(reply, 404, 'NO_SUCH_RUN', 'there is no such lap')
      if (reply.raw.destroyed) return reply.hijack() // the visitor left while we were looking
      const who = visitor(request)
      const open = watching.get(who) ?? 0
      if (open >= limits.streamsPerVisitor || [...watching.values()].reduce((sum, n) => sum + n, 0) >= limits.streams)
        return refuse(reply, 503, 'TOO_MANY_STREAMS', 'too many live pages are open, please close one or try again soon')
      watching.set(who, open + 1)
      const asked = Number(request.headers['last-event-id'] ?? -1)
      let last = Number.isSafeInteger(asked) && asked >= -1 ? asked : -1
      reply.hijack()
      const out = reply.raw
      out.writeHead(200, { ...SAFE, ...OPEN, 'content-type': 'text/event-stream', 'cache-control': 'no-store', 'x-accel-buffering': 'no' })

      let again = true
      let sending = false
      const send = async () => {
        again = true
        if (sending) return
        sending = true
        try {
          while (again && !out.writableEnded) {
            again = false
            for (const event of (await store.events(id, last)) as RunEvent[]) {
              last = event.seq
              out.write(`id: ${event.seq}\nevent: ${event.kind}\ndata: ${JSON.stringify(event)}\n\n`)
            }
            // The final state can arrive before the last events are read, so check after sending.
            if (!again && FINISHED.includes((await store.run(id))!.state) && !(await store.events(id, last)).length) out.end()
          }
        } catch (error) {
          console.error(error)
          out.end() // the visitor's client reconnects from the last event it saw
        } finally {
          sending = false
        }
      }
      const beat = setInterval(() => out.write(': still here\n\n'), 15_000)
      store.changes.on(id, send)
      out.on('close', () => {
        clearInterval(beat)
        store.changes.off(id, send)
        const left = watching.get(who)! - 1
        if (left) watching.set(who, left)
        else watching.delete(who)
      })
      await send()
    },
  )

  return app
}
