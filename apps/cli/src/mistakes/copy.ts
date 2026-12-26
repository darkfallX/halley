import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readdirSync, realpathSync, rmSync, symlinkSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

/** Planted code can write or delete the wrong file. So it only ever runs in here, and git ignores this folder. */
export const HOME = resolve('target/mistakes')
export const COPY = `${HOME}/copy`

/** A copy of every file that git knows, and nothing else: no keys, no database, no settings of our own. */
export function makeCopy() {
  removeCopy()
  const files = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8' }).split('\0').filter(Boolean)
  for (const file of files.filter(f => existsSync(f))) {
    mkdirSync(dirname(`${COPY}/${file}`), { recursive: true })
    copyFileSync(file, `${COPY}/${file}`)
  }
  for (const folder of ['tmp', 'home']) mkdirSync(`${HOME}/${folder}`, { recursive: true })
  shareLibraries()
}
export const removeCopy = () => {
  for (const folder of ['copy', 'tmp', 'home']) rmSync(`${HOME}/${folder}`, { recursive: true, force: true })
}

/** The libraries are links to the real ones. Our own packages are links into the copy, or the planted code would never run. */
function shareLibraries() {
  const link = (to: string, from: string) => {
    mkdirSync(dirname(from), { recursive: true })
    symlinkSync(realpathSync(to), from, 'junction')
  }
  link('node_modules', `${COPY}/node_modules`)
  for (const top of ['packages', 'apps'])
    for (const name of readdirSync(top)) {
      const from = `${top}/${name}/node_modules`
      if (!existsSync(from) || !existsSync(`${COPY}/${top}/${name}`)) continue
      for (const entry of readdirSync(from).filter(e => !e.startsWith('.'))) {
        if (entry === '@orbit')
          for (const own of readdirSync(`${from}/@orbit`)) link(`${COPY}/packages/${own}`, `${COPY}/${from}/@orbit/${own}`)
        else if (entry.startsWith('@'))
          for (const e of readdirSync(`${from}/${entry}`)) link(`${from}/${entry}/${e}`, `${COPY}/${from}/${entry}/${e}`)
        else link(`${from}/${entry}`, `${COPY}/${from}/${entry}`)
      }
    }
}

/** Only what a program needs to start. Whatever else is set on this computer, a key for example, is not passed on. */
const NEEDED =
  /^(path|pathext|systemroot|systemdrive|windir|comspec|programfiles.*|programdata|programw6432|commonprogram.*|processor_.*|lang|cc|cxx)$/i
export function bareSettings(more: Record<string, string> = {}) {
  const kept = Object.entries(process.env).filter(([name]) => NEEDED.test(name))
  const [home, tmp] = [`${HOME}/home`, `${HOME}/tmp`]
  return { ...Object.fromEntries(kept), HOME: home, USERPROFILE: home, TEMP: tmp, TMP: tmp, TMPDIR: tmp, NO_COLOR: '1', ...more }
}
/** For the TypeScript half: the program, its workers and whatever they start can only reach this computer. */
export const noInternet = () => ({ NODE_OPTIONS: `--import ${pathToFileURL(`${COPY}/apps/cli/src/mistakes/no-internet.ts`).href}` })
/** Rust's own folders. They are only read: nothing is ever downloaded. */
export const rustSettings = () => ({
  CARGO_HOME: process.env.CARGO_HOME ?? `${homedir()}/.cargo`,
  RUSTUP_HOME: process.env.RUSTUP_HOME ?? `${homedir()}/.rustup`,
  CARGO_TARGET_DIR: `${HOME}/build`,
  CARGO_NET_OFFLINE: 'true',
})
