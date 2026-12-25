import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

const running = (pid: number) => {
  try {
    process.kill(pid, 0) // asks whether it exists. Nothing is stopped
    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM'
  }
}
/**
 * When a program began, in the computer's own count. Containers use the same few numbers again after every start, so the
 * number alone could belong to something else by now. Empty where the system does not say, as on Windows and macOS.
 */
export function beganAt(pid: number): string {
  try {
    return readFileSync(`/proc/${pid}/stat`, 'utf8').split(') ').at(-1)!.split(' ')[19]!
  } catch {
    return ''
  }
}

/** Two programs writing to one database would ruin it, and the database does not notice by itself. Returns how to let go. */
export function claim(folder: string): () => void {
  const file = `${folder}.lock`
  mkdirSync(dirname(file), { recursive: true })
  for (;;) {
    try {
      writeFileSync(file, `${process.pid} ${beganAt(process.pid)}`, { flag: 'wx' })
      return () => rmSync(file, { force: true })
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
      const [number, began] = readFileSync(file, 'utf8').split(' ')
      const owner = Number(number)
      if (owner && owner !== process.pid && running(owner) && (!began || began === beganAt(owner)))
        throw new Error(`Halley is already running here (process ${owner}). Stop it first. If you are sure it is not, delete ${file}`)
      rmSync(file, { force: true }) // left by a program that was killed
    }
  }
}
