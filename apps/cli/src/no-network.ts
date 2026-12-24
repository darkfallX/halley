/** Loaded first by the offline demo, and by every program it starts. After this, nothing can open a connection. */
import { Socket } from 'node:net'

Socket.prototype.connect = () => {
  throw new Error('the offline demo tried to use the internet')
}
