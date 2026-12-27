import type { FastifyInstance, FastifyReply } from 'fastify'
import type { Store } from '@orbit/db'
import { sha256 } from '@orbit/domain'
import type { Evidence } from '@orbit/sdk'
import { stampOf } from './notary.ts'
import type { Recorded } from './recorded.ts'
import { ID } from './server.ts'

type Files = Record<string, string>
const signed = (files: Files | null) => (files?.['manifest.json'] ? sha256(files['manifest.json']) : null)

/** One place to find the signed files of anything we ran, together with those of its parts. What ran before this copy was made comes from `recorded`. */
export function evidenceRoutes(
  app: FastifyInstance,
  store: Store,
  refuse: (reply: FastifyReply, status: number, code: string, message: string) => unknown,
  recorded?: Recorded,
  notary?: () => { contract: string; signer: string } | null,
) {
  const find = async (id: string): Promise<{ about: Evidence; files: Files | null } | null> => {
    const run = await store.run(id)
    if (run) {
      const [files, parts] = [await store.bundle(id), await store.partsOf(id)]
      const about = {
        id,
        kind: 'run' as const,
        name: run.route,
        state: run.state,
        signed: signed(files),
        stamp: stampOf(await store.stamps.of(id), notary?.() ?? null),
        parts: parts.map(p => ({ id: p.id, kind: p.kind, name: p.name, state: p.state, signed: signed(p.bundle), parts: [] })),
      }
      return {
        about,
        files:
          files &&
          Object.assign(
            {},
            files,
            ...parts.map(p => Object.fromEntries(Object.entries(p.bundle ?? {}).map(([name, text]) => [`${p.name}/${name}`, text]))),
          ),
      }
    }
    const tried = await store.experiment(id)
    if (!tried) return (await recorded?.find(id)) ?? null
    return {
      about: {
        id,
        kind: tried.scenario === 'plan' ? 'plan' : 'experiment',
        name: tried.scenario,
        state: tried.state,
        signed: signed(tried.bundle),
        parts: [],
      },
      files: tried.bundle,
    }
  }
  app.get('/v1/evidence', { schema: { summary: 'The signed files that came with this copy, ready to check' } }, async () => ({
    recorded: (await recorded?.list()) ?? [],
  }))
  app.get<{ Params: { id: string } }>(
    '/v1/evidence/:id',
    { schema: { summary: 'What can be checked about a run, a plan or an experiment, and about each of its parts', params: ID } },
    async (request, reply) => {
      return (await find(request.params.id))?.about ?? refuse(reply, 404, 'NO_EVIDENCE', 'there is nothing with that number')
    },
  )
  app.get<{ Params: { id: string } }>(
    '/v1/evidence/:id/bundle',
    { schema: { summary: 'Every signed file. The parts of a Full Orbit are in folders named after each leg.', params: ID } },
    async (request, reply) => {
      return (await find(request.params.id))?.files ?? refuse(reply, 404, 'NO_EVIDENCE', 'there are no signed files for that yet')
    },
  )
}
