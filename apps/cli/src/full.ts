import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { join, relative } from 'node:path'
import { dirname } from 'node:path'
import { formatUnits } from '@orbit/domain'
import type { Bundle } from '@orbit/evidence'
import { LEGS, verifyOrbit } from '@orbit/full-orbit'
import { verifyJourney } from '@orbit/journeys'
import { verifyExperiment } from '@orbit/lab'
import { verifyLap } from '@orbit/routes'
import { signerOf } from '@orbit/setup'
import type { Halley, OrbitReport } from '@orbit/sdk'

const show = (atoms: string, decimals = 7) => formatUnits(BigInt(atoms), decimals).replace(/\.?0+$/, '')

/** Through the public API, like a visitor would. */
export async function runFull(halley: Halley) {
  console.log('One test dollar goes through four apps in turn. Everything else runs beside it. This takes about five minutes.\n')
  const began = Date.now()
  const { id } = await halley.startOrbit()
  console.log(`Orbit ${id}`)
  for await (const { kind, body } of halley.watch(id)) {
    if (kind === 'orbit.health')
      console.log(`${clock(began)}  The public dollar is home, says the registry on Stellar in ledger ${body.readAtLedger}. Setting off.`)
    if (kind !== 'step.state') continue
    const leg = LEGS[Number(body.step)]!
    const left = body.left ? `, ${show(String(body.left))} came back` : ''
    const text = {
      OBSERVED: 'set off',
      CHECKED: `done${left}`,
      REJECTED_PREFLIGHT: `stopped (${body.ended})`,
      CANCELLED: `never set off: ${body.why}`,
    }[String(body.to)]
    if (text) console.log(`${clock(began)}  ${leg.carries ? '$' : ' '} ${leg.name.padEnd(46)} ${text}`)
  }
  await halley.receipt(id)
  const { orbit } = await halley.run(id)
  print(orbit!)
  const folder = `evidence/orbits/${id}`
  for (const [name, text] of Object.entries(await halley.evidenceFiles(id))) {
    await mkdir(dirname(`${folder}/${name}`), { recursive: true })
    await writeFile(`${folder}/${name}`, text)
  }
  console.log(`\nSaved in ${folder}. Check it yourself: pnpm orbit full verify --bundle ${folder}`)
  if (orbit!.state !== 'COMPLETED') process.exitCode = 1
}
const clock = (began: number) => `${((Date.now() - began) / 1000).toFixed(0).padStart(4)}s`

function print(r: OrbitReport) {
  console.log(`\n${r.state}. ${r.counts.completed} of ${r.counts.eligible} legs completed, ${r.counts.attempted} attempted.`)
  if (r.dollar)
    console.log(
      r.dollar.ended
        ? `The dollar: ${show(r.dollar.started)} set off, ${show(r.dollar.ended)} came home.`
        : `The dollar: ${show(r.dollar.started)} set off, and it stopped at "${LEGS.find(l => l.id === r.dollar!.stoppedAt)!.name}".`,
    )
  for (const l of r.legs) if (l.why) console.log(`! ${l.name}: ${l.result}. ${l.why}`)
  console.log('\nWhat moved, by coin and network:')
  for (const t of r.totals)
    console.log(
      `  ${t.network.padEnd(12)} ${t.coin.split(':')[0]!.slice(0, 12).padEnd(12)} sent ${show(t.sent, t.decimals).padStart(14)}  received ${show(t.received, t.decimals).padStart(14)}  in ${t.transactions} transactions`,
    )
  for (const [title, lines] of [
    ['Still waiting', r.pending],
    ['Left behind', r.remaining],
    ['Not possible here', r.missing],
    ['Note', r.limits],
  ] as const)
    for (const line of lines) console.log(`${title}: ${line}`)
}

export async function checkFull(folder: string | undefined) {
  if (!folder) throw new Error('say which one with --bundle evidence/orbits/<number>')
  const names = (await readdir(folder, { recursive: true, withFileTypes: true }))
    .filter(f => f.isFile())
    .map(f => relative(folder, join(f.parentPath, f.name)).replaceAll('\\', '/'))
  const files: Bundle = Object.fromEntries(await Promise.all(names.map(async n => [n, await readFile(`${folder}/${n}`, 'utf8')] as const)))
  const manifest = await signerOf(files)
  const rows = await verifyOrbit(files, manifest.evidenceKey, async (leg, inside) => {
    if (leg.kind === 'trial') return verifyExperiment(inside, manifest)
    if (leg.route === 'R01') return Object.entries(await verifyLap(inside, manifest)).map(([what, verdict]) => ({ what, verdict }))
    return verifyJourney(inside, manifest)
  })
  for (const r of rows) if (r.verdict !== 'verified') console.log(`NO  ${r.what}: ${r.verdict}`)
  const groups = new Map<string, [number, number]>()
  for (const r of rows) {
    const part = LEGS.find(l => r.what.startsWith(`${l.id}: `))?.name ?? 'The orbit itself'
    const [good, all] = groups.get(part) ?? [0, 0]
    groups.set(part, [good + (r.verdict === 'verified' ? 1 : 0), all + 1])
  }
  for (const [part, [good, all]] of groups) console.log(`${good === all ? 'ok ' : 'NO '} ${part.padEnd(46)} ${good} of ${all}`)
  const good = rows.filter(r => r.verdict === 'verified').length
  console.log(`${good} of ${rows.length} confirmed`)
  if (good !== rows.length) process.exitCode = 1
}
