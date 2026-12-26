/** Loaded first by every program that runs planted code. After this it can only connect to this computer itself. */
import { Socket } from 'node:net'

const connect = Socket.prototype.connect as (this: Socket, ...args: unknown[]) => Socket
Socket.prototype.connect = function (this: Socket, ...args: unknown[]) {
  const first = Array.isArray(args[0]) ? args[0][0] : args[0]
  const host = typeof first === 'object' ? (first as { host?: string }).host : typeof args[1] === 'string' ? args[1] : undefined
  if (host && !['127.0.0.1', '::1', 'localhost'].includes(host)) throw new Error(`a planted mistake tried to reach ${host}`)
  return connect.apply(this, args)
} as typeof Socket.prototype.connect
