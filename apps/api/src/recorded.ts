import { readFile, readdir } from 'node:fs/promises'
import { join, relative } from 'node:path'
import { sha256 } from '@orbit/domain'
import type { Evidence, RecordedEvidence } from '@orbit/sdk'

type Files = Record<string, string>
type Kept = RecordedEvidence & { folder: string }

/** The signed files that came with this copy of Halley. They can be checked before anything has run here. */
export class Recorded {
  readonly #folder: string
  #kept: Promise<Kept[]> | null = null
  constructor(folder: string) {
    this.#folder = folder
  }

  async list(): Promise<RecordedEvidence[]> {
    return (await (this.#kept ??= this.#look())).map(({ folder: _, ...rest }) => rest)
  }
  async find(id: string): Promise<{ about: Evidence; files: Files } | null> {
    const kept = (await (this.#kept ??= this.#look())).find(k => k.id === id)
    if (!kept) return null
    const files: Files = {}
    for (const entry of await readdir(kept.folder, { recursive: true, withFileTypes: true })) {
      if (entry.isFile())
        files[relative(kept.folder, join(entry.parentPath, entry.name)).replaceAll('\\', '/')] = await readFile(
          join(entry.parentPath, entry.name),
          'utf8',
        )
    }
    const parts = Object.keys(files)
      .filter(name => name.endsWith('/manifest.json'))
      .map(name => {
        const { runId } = JSON.parse(files[name]!) as { runId: string }
        return { id: runId, kind: 'run' as const, name: name.split('/')[0]!, state: 'recorded', signed: sha256(files[name]!), parts: [] }
      })
    return { about: { id, kind: kept.kind, name: kept.name, state: 'recorded', signed: sha256(files['manifest.json']!), parts }, files }
  }

  async #look(): Promise<Kept[]> {
    const places = [
      ['.', 'run'],
      ['journeys', 'run'],
      ['orbits', 'run'],
      ['experiments', 'experiment'],
      ['plans', 'plan'],
    ] as const
    const found = await Promise.all(
      places.map(async ([place, kind]) => {
        const inside = await readdir(join(this.#folder, place), { withFileTypes: true }).catch(() => [])
        return Promise.all(
          inside
            .filter(e => e.isDirectory())
            .map(async ({ name }): Promise<Kept | null> => {
              const folder = join(this.#folder, place, name)
              const text = await readFile(join(folder, 'manifest.json'), 'utf8').catch(() => null)
              if (!text) return null
              const { runId } = JSON.parse(text) as { runId: string }
              return {
                id: runId,
                kind,
                name: place === '.' ? 'R01' : place === 'orbits' ? 'R10' : place === 'plans' ? 'plan' : name,
                folder,
              }
            }),
        )
      }),
    )
    return found.flat().filter(k => k !== null)
  }
}
