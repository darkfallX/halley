/** Checks this computer, starts Halley and opens it in your browser. Test money only. Run: pnpm demo */
import { spawn, spawnSync } from 'node:child_process'
import { readSettings } from '../../api/src/settings.ts'

const { host, port } = readSettings(process.env)
const url = `http://${host === '0.0.0.0' ? '127.0.0.1' : host}:${port}`
const isHalley = () =>
  fetch(`${url}/v1/status`).then(
    async r => r.ok && 'dollar' in ((await r.json()) as object),
    () => false,
  )
function open() {
  const [command, ...args] = { win32: ['cmd', '/c', 'start', '', url], darwin: ['open', url] }[process.platform as string] ?? [
    'xdg-open',
    url,
  ]
  // No browser on this computer is fine: the address is on the screen.
  spawn(command!, args, { stdio: 'ignore', detached: true })
    .on('error', () => {})
    .unref()
  console.log(`\nOpen ${url} if your browser did not.\n`)
}

if (await isHalley()) {
  console.log('Halley is already running.')
  open()
} else {
  const steps = [['apps/cli/src/doctor.ts'], ['--run', 'build']]
  for (const args of steps) if (spawnSync(process.execPath, args, { stdio: 'inherit' }).status) process.exit(1)
  const server = spawn(process.execPath, ['apps/api/src/main.ts'], { stdio: 'inherit' })
  server.on('close', code => process.exit(code ?? 0))
  // The server hears Ctrl+C too, and finishes the laps in progress before it stops.
  for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => {})
  while (!(await isHalley())) await new Promise(wait => setTimeout(wait, 300))
  open()
}
