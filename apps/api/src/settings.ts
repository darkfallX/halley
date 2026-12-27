export type Settings = {
  host: string
  port: number
  everyMinutes: number | null
  orbitMinutes: number | null
  watchSeconds: number | null
  backUpHours: number | null
  readyAccounts: number
  readyCopies: number
  trustProxy: boolean
  visitorHeader: string | null
  localAlerts: boolean
  /** The code that runs here, as its commit on GitHub. Railway writes it down by itself. */
  commit: string | null
}

/** Reads the settings, and refuses to start on one that is wrong or unsafe. `.env.example` lists them all. */
export function readSettings(env: Record<string, string | undefined>): Settings {
  const number = (name: string, fallback: number, most: number, whole = true) => {
    const text = env[name]?.trim()
    const value = text ? Number(text) : fallback
    if (!Number.isFinite(value) || value < 0 || value > most || (whole && !Number.isInteger(value)))
      throw new Error(`${name} must be a ${whole ? 'whole ' : ''}number from 0 to ${most}, and it is "${text}"`)
    return value
  }
  const flag = (name: string) => {
    const text = env[name]?.trim() || '0'
    if (text !== '0' && text !== '1') throw new Error(`${name} must be 0 or 1, and it is "${text}"`)
    return text === '1'
  }
  const settings: Settings = {
    host: env.HOST?.trim() || '127.0.0.1',
    port: number('PORT', 8787, 65_535),
    everyMinutes: number('LAP_EVERY_MINUTES', 5, 1_440, false) || null,
    orbitMinutes: number('ORBIT_EVERY_MINUTES', 60, 1_440) || null,
    watchSeconds: number('WATCH_EVERY_SECONDS', 60, 86_400) || null,
    backUpHours: number('BACKUP_EVERY_HOURS', 6, 168, false) || null,
    readyAccounts: number('READY_ACCOUNTS', 3, 50),
    readyCopies: number('READY_COPIES', 2, 20),
    trustProxy: flag('TRUST_PROXY'),
    visitorHeader: env.VISITOR_HEADER?.trim().toLowerCase() || null,
    localAlerts: flag('LOCAL_ALERTS'),
    commit: /^[0-9a-f]{40}$/.exec(env.RAILWAY_GIT_COMMIT_SHA ?? '')?.[0] ?? null,
  }
  if (settings.visitorHeader && !/^[a-z][a-z0-9-]*$/.test(settings.visitorHeader))
    throw new Error(`VISITOR_HEADER must be the name of a header, such as x-real-ip, and it is "${settings.visitorHeader}"`)
  // Otherwise a stranger could make this server send messages to machines behind it.
  if (settings.localAlerts && !['127.0.0.1', '::1', 'localhost'].includes(settings.host))
    throw new Error(`LOCAL_ALERTS=1 is only for a server that listens on this computer, and HOST is "${settings.host}"`)
  return settings
}
