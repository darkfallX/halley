const TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1
  return n >>> 0
})
export const crc32 = (data: Uint8Array) => (data.reduce((c, b) => TABLE[(c ^ b) & 255]! ^ (c >>> 8), 0xffffffff) ^ 0xffffffff) >>> 0

/** A plain zip file, without squeezing. Unzip it, and the command line tool can check it as it is. */
export function zip(files: Record<string, string>): Blob {
  const text = new TextEncoder()
  const [parts, index]: [Uint8Array<ArrayBuffer>[], Uint8Array<ArrayBuffer>[]] = [[], []]
  let at = 0
  const row = (fields: [size: 2 | 4, value: number][]) => {
    const out = new DataView(new ArrayBuffer(fields.reduce((n, [size]) => n + size, 0)))
    let i = 0
    for (const [size, value] of fields) {
      if (size === 2) out.setUint16(i, value, true)
      else out.setUint32(i, value, true)
      i += size
    }
    return new Uint8Array(out.buffer)
  }
  for (const [path, content] of Object.entries(files)) {
    const [name, data] = [text.encode(path), text.encode(content)]
    // Version 2.0, names in UTF-8, not squeezed, and the first day a zip file can hold.
    const shared: [2 | 4, number][] = [
      [2, 20],
      [2, 0x800],
      [2, 0],
      [2, 0],
      [2, 0x21],
      [4, crc32(data)],
      [4, data.length],
      [4, data.length],
      [2, name.length],
      [2, 0],
    ]
    const head = row([[4, 0x04034b50], ...shared])
    parts.push(head, name, data)
    index.push(row([[4, 0x02014b50], [2, 20], ...shared, [2, 0], [2, 0], [2, 0], [4, 0], [4, at]]), name)
    at += head.length + name.length + data.length
  }
  const size = index.reduce((n, p) => n + p.length, 0)
  const count = Object.keys(files).length
  return new Blob(
    [
      ...parts,
      ...index,
      row([
        [4, 0x06054b50],
        [2, 0],
        [2, 0],
        [2, count],
        [2, count],
        [4, size],
        [4, at],
        [2, 0],
      ]),
    ],
    { type: 'application/zip' },
  )
}
