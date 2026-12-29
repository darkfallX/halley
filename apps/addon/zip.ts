import { crc32, deflateRawSync } from 'node:zlib'

/** Puts files into one ZIP that every computer can open. The same files always give the same bytes. */
export function zip(files: { name: string; data: Uint8Array }[]): Buffer {
  const parts: Buffer[] = []
  const list: Buffer[] = []
  let at = 0
  for (const { name, data } of files) {
    const [title, small] = [Buffer.from(name), deflateRawSync(data, { level: 9 })]
    // Version 2.0, names in UTF-8, deflated, and 1 January 2026 as the day of every file.
    const facts = Buffer.alloc(26)
    facts.writeUInt16LE(20, 0)
    facts.writeUInt16LE(0x0800, 2)
    facts.writeUInt16LE(8, 4)
    facts.writeUInt16LE((46 << 9) | (1 << 5) | 1, 8)
    facts.writeUInt32LE(crc32(data), 10)
    facts.writeUInt32LE(small.length, 14)
    facts.writeUInt32LE(data.length, 18)
    facts.writeUInt16LE(title.length, 22)
    const place = Buffer.alloc(14)
    place.writeUInt32LE(at, 10)
    const part = Buffer.concat([Buffer.from('PK\x03\x04'), facts, title, small])
    parts.push(part)
    list.push(Buffer.concat([Buffer.from('PK\x01\x02\x14\x00'), facts, place, title]))
    at += part.length
  }
  const index = Buffer.concat(list)
  const end = Buffer.alloc(22)
  end.write('PK\x05\x06', 'latin1')
  end.writeUInt16LE(files.length, 8)
  end.writeUInt16LE(files.length, 10)
  end.writeUInt32LE(index.length, 12)
  end.writeUInt32LE(at, 16)
  return Buffer.concat([...parts, index, end])
}
