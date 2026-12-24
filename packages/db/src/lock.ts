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

/** Two programs writing to one database would ruin it, and the database does not notice by itself. Returns how to let go. */
export function claim(folder: string): () => void {
  const file = `${folder}.lock`
  mkdirSync(dirname(file), { recursive: true })
  for (;;) {
    try {
      writeFileSync(file, String(process.pid), { flag: 'wx' })
      return () => rmSync(file, { force: true })
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
      const owner = Number(readFileSync(file, 'utf8'))
      if (owner && owner !== process.pid && running(owner))
        throw new Error(`Halley is already running here (process ${owner}). Stop it first. If you are sure it is not, delete ${file}`)
      rmSync(file, { force: true }) // left by a program that was killed
    }
  }
}
