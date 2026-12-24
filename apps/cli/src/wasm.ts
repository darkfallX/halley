import { sha256 } from '@orbit/domain'

type Section = { id: number; body: Uint8Array }
class Reader {
  at = 0
  readonly bytes: Uint8Array
  constructor(bytes: Uint8Array) {
    this.bytes = bytes
  }
  byte() {
    if (this.at >= this.bytes.length) throw new Error('the contract file ends too early')
    return this.bytes[this.at++]!
  }
  /** A number of up to 64 bits. Only its low 32 are kept, which is enough for every index and length. */
  number() {
    let [value, shift, next] = [0, 0, 0]
    do {
      next = this.byte()
      if (shift < 32) value |= (next & 127) << shift
      shift += 7
    } while (next & 128)
    return value >>> 0
  }
  take(length: number) {
    if (this.at + length > this.bytes.length) throw new Error('the contract file ends too early')
    return this.bytes.subarray(this.at, (this.at += length))
  }
  list<T>(read: () => T) {
    return Array.from({ length: this.number() }, read)
  }
}
const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString('hex')

function sectionsOf(file: Uint8Array): Section[] {
  const r = new Reader(file)
  if (hex(r.take(8)) !== '0061736d01000000') throw new Error('this is not a contract file')
  const found: Section[] = []
  while (r.at < file.length) found.push({ id: r.byte(), body: r.take(r.number()) })
  return found
}

/** One function as text, where every call and every type is a hole that says what belongs there, not its number. */
type Piece = string | { call: number }
function bodyOf(code: Uint8Array, types: string[]): Piece[] {
  const r = new Reader(code)
  const pieces: Piece[] = []
  let from = 0
  const hole = (start: number, piece: Piece) => {
    pieces.push(hex(code.subarray(from, start)), piece)
    from = r.at
  }
  r.list(() => [r.number(), r.byte()])
  while (r.at < code.length) {
    const op = r.byte()
    const start = r.at
    if (op === 0x02 || op === 0x03 || op === 0x04) {
      // A block names a simple type in one byte, or else a numbered one.
      if (code[r.at]! >= 0x40 && code[r.at]! < 0x80) r.byte()
      else hole(start, `<type ${types[r.number()]}>`)
    } else if (op === 0x10) hole(start, { call: r.number() })
    else if (op === 0x11) {
      hole(start, `<type ${types[r.number()]}>`)
      r.number()
    } else if (op === 0x0e) {
      r.list(() => r.number())
      r.number()
    } else if (op === 0x1c) r.list(() => r.byte())
    else if (op === 0x0c || op === 0x0d || (op >= 0x20 && op <= 0x26) || (op >= 0x3f && op <= 0x42)) r.number()
    else if (op >= 0x28 && op <= 0x3e) {
      r.number()
      r.number()
    } else if (op === 0x43) r.take(4)
    else if (op === 0x44) r.take(8)
    else if (op === 0xfc) {
      const more = r.number()
      if (more > 17) throw new Error(`an instruction we do not know: fc ${more}`)
      for (let n = [8, 10, 12, 14].includes(more) ? 2 : more > 8 ? 1 : 0; n; n--) r.number()
    } else if (!(op <= 0x01 || op === 0x05 || op === 0x0b || op === 0x0f || op === 0x1a || op === 0x1b || (op >= 0x45 && op <= 0xc4)))
      throw new Error(`an instruction we do not know: ${op.toString(16)}`)
  }
  pieces.push(hex(code.subarray(from)))
  return pieces
}

/**
 * A fingerprint that does not depend on the order in which the compiler put the functions, and on nothing else. Rust orders
 * them differently on Windows and on Linux. Every other byte counts: imports, exports, data, notes and each instruction.
 */
export function fingerprintInAnyOrder(file: Uint8Array): string {
  const all = sectionsOf(file)
  const of = (id: number) => new Reader(all.find(s => s.id === id)?.body ?? new Uint8Array([0]))
  if (all.some(s => s.id === 8 || s.id === 9)) throw new Error('a start function or a table of functions: this check does not cover them')
  const typeReader = of(1)
  const types = typeReader.list(() => {
    const start = typeReader.at
    typeReader.byte()
    typeReader.list(() => typeReader.byte())
    typeReader.list(() => typeReader.byte())
    return hex(typeReader.bytes.subarray(start, typeReader.at))
  })
  const text = (r: Reader) => Buffer.from(r.take(r.number())).toString('utf8')
  const importReader = of(2)
  const imports = importReader.list(() => {
    const name = `${text(importReader)}.${text(importReader)}`
    if (importReader.byte() !== 0) throw new Error('it imports something that is not a function')
    return `import ${name} ${types[importReader.number()]}`
  })
  const [kindReader, codeReader, exportReader] = [of(3), of(10), of(7)]
  const kinds = kindReader.list(() => types[kindReader.number()])
  const bodies = codeReader.list(() => bodyOf(codeReader.take(codeReader.number()), types))
  if (kinds.length !== bodies.length) throw new Error('some functions have no code')

  // Each round, a function is described by its own code and by what it calls. After as many rounds as there are functions,
  // two that have the same description do the same.
  let names = [...imports, ...kinds.map(k => `function ${k}`)]
  for (let round = 0; round <= bodies.length; round++) {
    const before = names
    names = [
      ...imports,
      ...bodies.map((pieces, i) =>
        sha256(JSON.stringify([kinds[i], pieces.map(p => (typeof p === 'string' ? p : `<call ${before[p.call]}>`))])),
      ),
    ]
  }
  const exported = exportReader.list(() => {
    const [name, kind, index] = [text(exportReader), exportReader.byte(), exportReader.number()]
    return [name, kind, kind === 0 ? names[index] : index]
  })
  const rest = all.filter(s => ![1, 3, 7, 10].includes(s.id)).map(s => [s.id, hex(s.body)])
  return sha256(JSON.stringify([rest, imports, exported, names.slice(imports.length).sort(), types.toSorted()]))
}
