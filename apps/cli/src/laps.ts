import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { formatUnits } from '@orbit/domain'
import { type Manifest, type Recount, recount } from '@orbit/routes'
import { PUBLIC, readManifest } from '@orbit/setup'
import { connect } from '@orbit/stellar'

/** What we know about a missing dollar and Stellar cannot. By the transaction in which it left. */
const OURS: Record<string, string> = {
  '7de80d01c8e6371eab81ea39b346d50013c503ac5222fa8fc8b55f964e6999ba':
    'Our own update stopped our server while this dollar was away. The key of its account was only in memory, so nobody can bring it home',
}

/** Counts our dollars again from Stellar's record alone. Our own server is not asked. */
export async function countLaps(o: { own?: boolean; json?: boolean; out?: string }) {
  const whose: Manifest = o.own ? await readManifest() : JSON.parse(await readFile(PUBLIC, 'utf8'))
  const report = await recount(await connect(), whose)
  const told = { ...report, away: report.away.map(a => ({ ...a, ...(OURS[a.tx] && { why: OURS[a.tx] }) })) }
  console.log(o.json ? JSON.stringify(told, null, 2) : lapsText(told, o.own ? 'this copy' : 'our public copy'))
  if (!o.out) return
  await mkdir(dirname(o.out), { recursive: true })
  await writeFile(o.out, `${JSON.stringify(told, null, 2)}\n`)
}

const time = (iso: string) => `${iso.slice(0, 16).replace('T', ' ')} UTC`
const amount = (units: string) => formatUnits(BigInt(units), 7)
const dollars = (n: number) => `${n} test dollar${n === 1 ? '' : 's'}`

export function lapsText(r: Omit<Recount, 'away'> & { away: (Recount['away'][number] & { why?: string })[] }, whose: string): string {
  const far = r.everyLap ? 'That is every lap since its contracts were made.' : "Stellar's server has forgotten everything before that."
  const lines = [
    `The laps of ${whose}, counted from Stellar's own record. No key was used, and our server was not asked.`,
    `From ${time(r.from.at)} to ${time(r.to.at)}. ${far}`,
    '',
    `${dollars(r.left)} left, ${r.home} came home${r.onTheWay ? `, ${r.onTheWay} on the way` : ''}, ${r.away.length} did not come home.`,
  ]
  for (const a of r.away) {
    const holds = a.holds == null ? 'We could not see what its account holds now' : `Its account holds ${amount(a.holds)} test euros now`
    lines.push(
      '',
      `Not home: left ${time(a.at)} with ${amount(a.paid)} test dollars.`,
      `  transaction ${a.tx}`,
      `  account     ${a.account}`,
      `  ${holds}.${a.why ? ` ${a.why}.` : ''}`,
    )
  }
  for (const l of r.late) lines.push('', `Home late: ${Math.round(l.seconds / 60)} minutes after it left. Transaction ${l.home}`)
  return lines.join('\n')
}
