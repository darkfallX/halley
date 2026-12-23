import { randomBytes, randomUUID } from 'node:crypto'
import swagger from '@fastify/swagger'
import Fastify, { type FastifyReply } from 'fastify'
import { Conflict, LimitReached, type RunRow, type Store } from '@orbit/db'
import { formatUnits, parseUnits } from '@orbit/domain'
import { SCENARIOS, infoOf } from '@orbit/lab'
import { type Manifest, R01_STEPS } from '@orbit/routes'
import { NAMES, type Name, type Replay, type Sealed, load, replay, scenarios } from '@orbit/history'
import { type Question, NoAnswer } from '@orbit/market'
import { confirm } from '@orbit/mirror'
import { type CapacityQuestion, type CapacityReport, type Experiment, FINISHED, type Mirror, type Observation, type Run, type RunEvent, type Status } from '@orbit/sdk'

export const PUBLIC_LAP = 'public-lap'
export type ServerOptions = {
  store: Store
  manifest: Manifest
  /** Called when there is a new lap or experiment to run. */
  wake: () => void
  readyAccounts: () => number
  everyMinutes: number | null
  /** How often the watcher looks at the real network. */
  watchSeconds?: number | null
  /** Works out how much can go one way. Reads only. */
  measure?: (network: 'mainnet' | 'testnet', from: string, to: string, question: Question, maxLossBps?: number) => Promise<CapacityReport>
  limits?: Partial<typeof LIMITS>
  /** Set only behind a proxy we control. Otherwise visitors could fake their address. */
  trustProxy?: boolean
}
const LIMITS = { lapsPerSession: 5, sessionMinutes: 60, sessionsPerHour: 20, waiting: 20, lapsPerDay: 2_000, experimentsWaiting: 5, experimentsPerDay: 200, questionsPerHour: 60, freshAnswersPerHour: 40, answerSeconds: 60 }
const MAX_UNITS = 1_000n * 10_000_000n
const ID = { type: 'object', required: ['id'], properties: { id: { type: 'string', format: 'uuid' } } } as const

export async function buildServer(o: ServerOptions) {
  const { store } = o
  const limits = { ...LIMITS, ...o.limits }
  const app = Fastify({ trustProxy: o.trustProxy ?? false, bodyLimit: 4_096, forceCloseConnections: true, ajv: { customOptions: { removeAdditional: false, coerceTypes: false } } })
  await app.register(swagger, { openapi: { info: { title: 'Halley', version: '0.1.0', description: 'One dollar, in permanent orbit around Stellar. If it stops, you know exactly where. Test network only.' } } })

  const refuse = (reply: FastifyReply, status: number, code: string, message: string) => reply.code(status).send({ code, message })
  app.setErrorHandler((error: Error & { statusCode?: number; validation?: unknown }, _request, reply) => {
    if (error instanceof Conflict) return refuse(reply, 409, 'KEY_REUSED', error.message)
    if (error instanceof LimitReached) return refuse(reply, 429, 'SESSION_USED_UP', error.message)
    if (error.statusCode && error.statusCode < 500) return refuse(reply, error.statusCode, error.validation ? 'BAD_REQUEST' : 'REFUSED', error.message)
    console.error(error)
    return refuse(reply, 500, 'INTERNAL', 'something went wrong on our side')
  })
  app.setNotFoundHandler((_request, reply) => refuse(reply, 404, 'NOT_FOUND', 'there is nothing here'))

  const sessionOf = async (header = '') => {
    const token = /^Bearer (\S+)$/.exec(header)?.[1]
    return token ? store.session(token) : null
  }

  // Addresses are only counted in memory for an hour, never saved.
  let visits = new Map<string, number>()
  let questions = new Map<string, number>()
  let measured = 0
  const measuring = new Map<string, Promise<{ id: string; digest: string; report: CapacityReport }>>()
  const forget = setInterval(() => ([visits, questions, measured] = [new Map(), new Map(), 0]), 3_600_000).unref()
  app.addHook('onClose', async () => clearInterval(forget))

  app.get('/v1/openapi.json', { schema: { hide: true } }, async () => app.swagger())

  app.get('/v1/status', { schema: { summary: 'Is the dollar home, travelling or stopped?' } }, async (): Promise<Status> => {
    const laps = await store.latestRuns(PUBLIC_LAP, 50)
    const [newest] = laps
    // A lap that failed on our side says nothing about the route, so it changes nothing here.
    const verdict = laps.find(r => r.state === 'COMPLETED' || (r.report as Run['report'])?.stoppedAt?.fault === 'route')
    const last = verdict ? await store.run(verdict.id) : null
    const fresh = verdict && o.everyMinutes && Date.now() - verdict.created_at.getTime() < 2 * o.everyMinutes * 60_000
    const travelling = !!newest && !FINISHED.includes(newest.state)
    // Once stopped, it stays stopped until a lap gets home. A new attempt is not good news yet.
    const dollar = fresh && verdict.state !== 'COMPLETED' ? 'stopped' : travelling ? 'travelling' : fresh ? 'home' : 'unknown'
    return {
      network: 'testnet',
      dollar,
      travelling,
      lastLap: last && view(last, last.steps),
      lastHome: laps.find(r => r.state === 'COMPLETED')?.created_at.toISOString() ?? null,
      laps: laps.map(r => ({ id: r.id, state: r.state, at: r.created_at.toISOString() })),
      everyMinutes: o.everyMinutes,
      waiting: await store.runsWaiting(),
      readyAccounts: o.readyAccounts(),
    }
  })

  app.get('/v1/mirror', { schema: { summary: 'What would happen to a real dollar right now? Read-only: nothing is ever sent.' } }, async (): Promise<Mirror> => {
    // Enough looks to see a change through. Older ones cannot affect the answer.
    const seen = await store.observations<Observation>('mainnet', 10)
    const { looks, since, events, gaps } = await store.watchSummary('mainnet')
    const newest = seen[0]
    const current = !!newest && !!o.watchSeconds && Date.now() - newest.observed_at.getTime() < Math.max(3 * o.watchSeconds, 60) * 1_000
    const key = (l: { route: string; amount: string }) => `${l.route}/${l.amount}`
    // A look that saw nothing has no laps, so the list of routes comes from the last look that did.
    const known = seen.find(s => s.body.laps.length)?.body.laps ?? []
    return {
      latest: newest?.body ?? null,
      digest: newest?.digest ?? null,
      current,
      routes: known.map(lap => {
        const states = seen.toReversed().map(s => s.body.laps.find(l => key(l) === key(lap))?.state ?? 'unknown')
        return { route: lap.route, name: lap.name, amount: lap.amount, now: current ? states.at(-1)! : 'stale', confirmed: current ? confirm(states) : 'unknown' }
      }),
      looks,
      since: since?.toISOString() ?? null,
      events: { saved: events, lastLedger: await store.nextLedger('mainnet'), gaps },
    }
  })

  app.post<{ Body: CapacityQuestion }>(
    '/v1/capacity',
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
            ...Object.fromEntries(['amount', 'receive', 'atLeast'].map(name => [name, { type: 'string', pattern: '^[0-9]{1,10}(\\.[0-9]{1,7})?$' }])),
            maxLossBps: { type: 'integer', minimum: 1, maximum: 300 },
          },
        },
      },
    },
    async (request, reply) => {
      if (!o.measure) return refuse(reply, 503, 'BUSY', 'this is switched off here')
      const asked = (questions.get(request.ip) ?? 0) + 1
      if (asked > limits.questionsPerHour) return refuse(reply, 429, 'TOO_MANY_QUESTIONS', 'too many questions from here this hour')
      questions.set(request.ip, asked)
      const { network, from, to, maxLossBps, ...amounts } = request.body
      let question: Question
      try {
        question = Object.fromEntries(Object.entries(amounts).map(([name, text]) => [name, parseUnits(text, 7)]))
        if (Object.values(question).some(n => n === 0n)) throw new RangeError('zero')
      } catch {
        return refuse(reply, 400, 'BAD_AMOUNT', 'that is not an amount we can use')
      }
      if (question.atLeast && !question.amount) return refuse(reply, 400, 'BAD_AMOUNT', 'a minimum needs an amount to go with it')
      const key = JSON.stringify([network, from, to, maxLossBps ?? null, amounts.amount ?? null, amounts.receive ?? null, amounts.atLeast ?? null])
      const recent = await store.recentCapacity<CapacityReport>(key, limits.answerSeconds)
      if (recent) return { id: recent.id, digest: recent.digest, report: recent.body }
      // The same question asked twice at once is worked out once.
      let work = measuring.get(key)
      if (!work) {
        if (measured >= limits.freshAnswersPerHour) return refuse(reply, 503, 'BUSY', 'we have asked the network a lot this hour, please try again later')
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

  app.get<{ Params: { id: string } }>('/v1/capacity/:id', { schema: { summary: 'An answer given earlier', params: ID } }, async (request, reply) => {
    const found = await store.capacity<CapacityReport>(request.params.id)
    return found ? { id: found.id, digest: found.digest, report: found.body } : refuse(reply, 404, 'NO_SUCH_ANSWER', 'there is no such answer')
  })

  // The records never change while we run, so each is read once and each question about one is worked out once.
  const records = new Map<Name, Promise<Sealed>>()
  const record = (name: Name) => records.get(name) ?? (records.set(name, load(name)), records.get(name)!)
  const replays = new Map<string, Promise<Replay>>()
  const DATASET = { type: 'string', enum: NAMES }

  app.get('/v1/datasets', { schema: { summary: 'The recorded incidents, where they came from and what they leave out' } }, async () => ({
    datasets: await Promise.all(NAMES.map(async name => {
      const { digest, data } = await record(name)
      return { name, title: data.title, digest, source: data.source, coverage: data.coverage, notes: data.notes, facts: data.facts.length, losses: data.losses.length, ledgers: { first: data.ledgers[0]![0], last: data.ledgers.at(-1)![0], count: data.ledgers.length } }
    })),
  }))

  app.get<{ Params: { name: Name } }>('/v1/datasets/:name', { schema: { summary: 'One whole record, so that you can check it or replay it yourself', params: { type: 'object', required: ['name'], properties: { name: DATASET } } } }, request => record(request.params.name))

  app.post<{ Body: { dataset: Name; delay?: number } }>(
    '/v1/replays',
    {
      schema: {
        summary: 'Plays an incident back and says what each rule would have said, and when. The same question always gives the same answer.',
        body: { type: 'object', required: ['dataset'], additionalProperties: false, properties: { dataset: DATASET, delay: { type: 'integer', enum: [0, 5, 30, 60, 300], default: 5 } } },
      },
    },
    async request => {
      const { dataset, delay = 5 } = request.body
      const sealed = await record(dataset)
      const key = `${dataset} ${delay}`
      if (!replays.has(key)) replays.set(key, replay(sealed, { delay }))
      return { replay: await replays.get(key), scenarios: scenarios(sealed) }
    },
  )

  app.post('/v1/sessions', { schema: { summary: 'Get a short-lived pass to start laps. No account or wallet.' } }, async (request, reply) => {
    const seen = (visits.get(request.ip) ?? 0) + 1
    if (seen > limits.sessionsPerHour) return refuse(reply, 429, 'TOO_MANY_SESSIONS', 'too many sessions from here this hour')
    visits.set(request.ip, seen)
    const token = randomBytes(24).toString('base64url')
    await store.createSession(randomUUID(), token, limits.lapsPerSession, limits.sessionMinutes)
    return reply.code(201).send({ token, laps: limits.lapsPerSession, minutes: limits.sessionMinutes })
  })

  app.post<{ Body: { route: 'R01'; amount?: string } }>(
    '/v1/runs',
    {
      schema: {
        summary: 'Send a test dollar round. Repeating the same Idempotency-Key gives back the same lap.',
        headers: { type: 'object', required: ['idempotency-key'], properties: { 'idempotency-key': { type: 'string', minLength: 8, maxLength: 100 } } },
        body: {
          type: 'object',
          required: ['route'],
          additionalProperties: false,
          properties: { route: { type: 'string', enum: ['R01'] }, amount: { type: 'string', pattern: '^[0-9]{1,4}(\\.[0-9]{1,7})?$', default: '1' } },
        },
      },
    },
    async (request, reply) => {
      const session = await sessionOf(request.headers.authorization)
      if (!session) return refuse(reply, 401, 'NO_SESSION', 'start a session first')
      let atoms: bigint
      try {
        atoms = parseUnits(request.body.amount ?? '1', 7)
      } catch {
        return refuse(reply, 400, 'BAD_AMOUNT', 'that is not an amount we can use')
      }
      if (atoms < 10_000n || atoms > MAX_UNITS) return refuse(reply, 400, 'BAD_AMOUNT', 'choose an amount from 0.001 to 1000')
      if ((await store.runsWaiting()) >= limits.waiting || (await store.runsToday()) >= limits.lapsPerDay) return refuse(reply, 503, 'BUSY', 'too many laps are waiting, please try again soon')
      const made = await store.createRun(
        randomUUID(),
        { network: 'testnet', actor: session.id, idempotencyKey: request.headers['idempotency-key'] as string, route: 'R01', params: { atoms: atoms.toString() }, steps: R01_STEPS },
        session.id,
      )
      o.wake()
      return reply.code(made.created ? 202 : 200).send(made)
    },
  )

  app.get('/v1/scenarios', { schema: { summary: 'The things we can break on purpose, and what should happen each time' } }, async () => ({ scenarios: SCENARIOS.map(infoOf) }))

  app.post<{ Body: { scenario: string } }>(
    '/v1/experiments',
    {
      schema: {
        summary: 'Break something on purpose, on test contracts made just for this. Takes a few minutes. Repeating the same Idempotency-Key gives back the same experiment.',
        headers: { type: 'object', required: ['idempotency-key'], properties: { 'idempotency-key': { type: 'string', minLength: 8, maxLength: 100 } } },
        body: { type: 'object', required: ['scenario'], additionalProperties: false, properties: { scenario: { type: 'string', enum: SCENARIOS.map(s => s.id) } } },
      },
    },
    async (request, reply) => {
      const session = await sessionOf(request.headers.authorization)
      if (!session) return refuse(reply, 401, 'NO_SESSION', 'start a session first')
      const { waiting, today } = await store.experimentCounts()
      if (waiting >= limits.experimentsWaiting || today >= limits.experimentsPerDay) return refuse(reply, 503, 'BUSY', 'too many experiments are waiting, please try again later')
      const made = await store.createExperiment(randomUUID(), session.id, request.headers['idempotency-key'] as string, request.body.scenario)
      o.wake()
      return reply.code(made.created ? 202 : 200).send(made)
    },
  )

  app.get<{ Params: { id: string } }>('/v1/experiments/:id', { schema: { summary: 'What has happened so far, and what it showed', params: ID } }, async (request, reply) => {
    const found = await store.experiment(request.params.id)
    if (!found) return refuse(reply, 404, 'NO_SUCH_EXPERIMENT', 'there is no such experiment')
    const { id, scenario, state, created_at, timeline, report } = found
    return { id, scenario, state, createdAt: created_at.toISOString(), timeline, report } as Experiment
  })

  app.get<{ Params: { id: string } }>('/v1/experiments/:id/evidence', { schema: { summary: 'The signed files of a finished experiment', params: ID } }, async (request, reply) => {
    return (await store.experiment(request.params.id))?.bundle ?? refuse(reply, 404, 'NO_EVIDENCE', 'this experiment has no evidence yet')
  })

  app.get<{ Params: { id: string } }>('/v1/runs/:id', { schema: { summary: 'Where one lap is now', params: ID } }, async (request, reply) => {
    const run = await store.run(request.params.id)
    return run ? view(run, run.steps) : refuse(reply, 404, 'NO_SUCH_RUN', 'there is no such lap')
  })

  app.get<{ Params: { id: string } }>('/v1/runs/:id/receipt', { schema: { summary: 'The signed receipt, as a set of files', params: ID } }, async (request, reply) => {
    return (await store.bundle(request.params.id)) ?? refuse(reply, 404, 'NO_RECEIPT', 'this lap has no receipt yet')
  })

  app.get<{ Params: { id: string } }>('/v1/runs/:id/events', { schema: { summary: 'Live events. Send Last-Event-ID to continue where you left off.', params: ID } }, async (request, reply) => {
    const { id } = request.params
    if (!(await store.run(id))) return refuse(reply, 404, 'NO_SUCH_RUN', 'there is no such lap')
    const asked = Number(request.headers['last-event-id'] ?? -1)
    let last = Number.isSafeInteger(asked) && asked >= -1 ? asked : -1
    reply.hijack()
    const out = reply.raw
    out.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', 'x-accel-buffering': 'no' })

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
    })
    await send()
  })

  return app
}

function view(run: RunRow, steps: Run['steps']): Run {
  return {
    id: run.id,
    route: run.route,
    state: run.state,
    amount: formatUnits(BigInt(run.params.atoms ?? '0'), 7),
    public: run.actor === PUBLIC_LAP,
    createdAt: run.created_at.toISOString(),
    steps,
    report: run.report as Run['report'],
  }
}
