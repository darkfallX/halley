/** Can this computer run Halley? Changes nothing. Run: pnpm run doctor */
import { access, readFile, statfs } from 'node:fs/promises'
import { createServer } from 'node:net'
import { readSettings } from '../../api/src/settings.ts'

type Finding = { what: string; ok: boolean; detail: string; needed: boolean }
const findings: Finding[] = []
async function look(what: string, needed: boolean, work: () => Promise<string>) {
  try {
    findings.push({ what, needed, ok: true, detail: await work() })
  } catch (error) {
    findings.push({ what, needed, ok: false, detail: (error as Error).message })
  }
}
const reach = (name: string, url: string, body?: object) => async () => {
  const began = Date.now()
  const init = body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}
  const answer = await fetch(url, { ...init, signal: AbortSignal.timeout(15_000) }).catch(() => null)
  if (!answer?.ok) throw new Error(`${name} did not answer${answer ? ` as it should (${answer.status})` : '. Is there internet?'}`)
  return `answered in ${((Date.now() - began) / 1_000).toFixed(1)} s`
}

const least = [22, 18] as const
await look('Node', true, async () => {
  const [major, minor, patch] = process.versions.node.split('.').map(Number) as [number, number, number]
  if (major < least[0] || (major === least[0] && minor < least[1]))
    throw new Error(`this is ${process.versions.node}, and Halley needs ${least.join('.')} or newer`)
  // Halley works around it. The exam, and other programs, can wait for ever.
  const canHang = major === 22 && (minor < 23 || (minor === 23 && patch < 4))
  return `${process.versions.node}${canHang ? '. It works, and 22.23.4 cures a fault where a question to a server never ends' : ''}`
})
await look('Libraries', true, () =>
  access('node_modules/@types/node').then(
    () => 'installed',
    () => Promise.reject(new Error('not installed yet. Run: pnpm install')),
  ),
)
await look('Settings', true, async () => {
  const { host, port, everyMinutes } = readSettings(process.env)
  return `http://${host}:${port}, ${everyMinutes ? `a lap every ${everyMinutes} minutes` : 'no laps by themselves'}`
})
await look('Port', true, async () => {
  const { host, port } = readSettings(process.env)
  await new Promise<void>((done, fail) => {
    const probe = createServer().once('error', () =>
      fail(new Error(`something is already using port ${port}. Set PORT to another number, or stop it`)),
    )
    probe.listen(port, host, () => probe.close(() => done()))
  })
  return `${port} is free`
})
await look('Room on the disk', true, async () => {
  const { bavail, bsize } = await statfs('.')
  const gb = (bavail * bsize) / 1e9
  if (gb < 1) throw new Error(`only ${gb.toFixed(1)} GB left, and Halley wants 1`)
  return `${gb.toFixed(0)} GB`
})
const health = { jsonrpc: '2.0', id: 1, method: 'getHealth' }
await Promise.all([
  look("Stellar's test network", true, reach('the test network', 'https://soroban-testnet.stellar.org', health)),
  look('Its public records', true, reach('Horizon', 'https://horizon-testnet.stellar.org/fee_stats')),
  look('The real network, only watched', false, async () =>
    reach('the real network', (JSON.parse(await readFile('config/mainnet/watch.json', 'utf8')) as { rpc: string[] }).rpc[0]!, health)(),
  ),
])

for (const f of findings) console.log(`${f.ok ? 'ok   ' : f.needed ? 'FIX  ' : 'note '}  ${f.what}: ${f.detail}`)
const broken = findings.filter(f => !f.ok && f.needed)
console.log(broken.length ? `\n${broken.length} thing(s) to fix before Halley can start.` : '\nReady to start. Run: pnpm start')
if (broken.length) process.exitCode = 1
