import { open, readdir } from 'node:fs/promises'
import { join, relative } from 'node:path'

const PIECE = 1_048_576
const BLOCK = 512

/** What stands before every file and folder in a tar. Numbers are octal, and end with a zero. */
function header(name: string, size: number, isFolder: boolean): Buffer {
  if (Buffer.byteLength(name) > 100) throw new Error(`${name} is too long a name for a tar`)
  const octal = (n: number, width: number) => `${n.toString(8).padStart(width - 1, '0')}\0`
  const head = Buffer.alloc(BLOCK)
  head.write(name)
  head.write(octal(isFolder ? 0o700 : 0o600, 8), 100)
  head.write(octal(0, 8), 108) // owner
  head.write(octal(0, 8), 116) // group
  head.write(octal(size, 12), 124)
  head.write(octal(Math.floor(Date.now() / 1_000), 12), 136)
  head.write(isFolder ? '5' : '0', 156)
  head.write('ustar\x0000', 257)
  head.write(' '.repeat(8), 148) // where its own sum goes, which counts as spaces
  const sum = head.reduce((a, b) => a + b, 0)
  head.write(`${octal(sum, 7)} `, 148)
  return head
}

/** A whole folder as one tar, piece by piece, so that nothing needs to hold all of it. Node has nothing for this. */
export async function* tarOf(folder: string): AsyncGenerator<Buffer> {
  for (const entry of await readdir(folder, { recursive: true, withFileTypes: true })) {
    const path = join(entry.parentPath, entry.name)
    const name = `/${relative(folder, path).replaceAll('\\', '/')}`
    if (entry.isDirectory()) {
      yield header(name, 0, true)
      continue
    }
    const file = await open(path)
    try {
      const { size } = await file.stat()
      yield header(name, size, false)
      for (let at = 0; at < size; ) {
        const { buffer, bytesRead } = await file.read(Buffer.allocUnsafe(Math.min(PIECE, size - at)), { position: at })
        if (!bytesRead) throw new Error(`${name} became shorter while it was read`)
        yield buffer.subarray(0, bytesRead)
        at += bytesRead
      }
      if (size % BLOCK) yield Buffer.alloc(BLOCK - (size % BLOCK))
    } finally {
      await file.close()
    }
  }
  yield Buffer.alloc(2 * BLOCK)
}
