#!/usr/bin/env node
// An exam for Halley. It takes a private copy of the route, breaks one thing in it in secret, and asks Halley what is wrong.
// Then it checks the answer on Stellar itself. One file, nothing to install: node exam.mjs
import { createHash, generateKeyPairSync, randomInt, sign } from 'node:crypto'
import { existsSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { setTimeout as sleep } from 'node:timers/promises'

const HELP = `node exam.mjs [options]

  --server URL    the copy of Halley to examine (default: the public one)
  --rounds N      how many breaks in a row (default 1)
  --card ID       break this instead of something at random, for example pool-c-pays-less, or: nothing
  --cheat N       how much less a cheating pool pays, in percent (default: at random, from 1 to 50)
  --list FILE     play the breaks in this file, one a line, such as: pool-c-pays-less 12.5
                  With --save it goes on where an earlier try ended, and waits when the server has had enough for an hour
                  If it loses the connection it saves that round as unfinished and pauses. Recheck the full file after resuming.
  --laps HOURS    count the public dollar's laps on Stellar alone (default 24). Halley's server is not asked
  --recheck FILE  check rounds that were saved earlier, on Stellar alone. Halley's server is not asked
  --offline FILE  check only what needs no network: that no saved answer was changed
  --save FILE     save the rounds, so that anyone can recheck them
  --json          print one line of JSON per round
  --ours          for our own tests, so that they are counted apart

It ends with 0 if every answer was right, with 1 if one was wrong, and with 2 if it could not find out.`

const PUBLIC = 'https://orbitapi-production-374bf4ee.up.railway.app'
const RPC = ['https://soroban-testnet.stellar.org', 'https://soroban-rpc.testnet.stellar.gateway.fm']
const RECORD = 'https://horizon-testnet.stellar.org'
const NETWORK = 'Test SDF Network ; September 2015'
/** The code that every copy has to run. Build the contracts yourself, and you get the same fingerprints. */
const CODE = {
  pool: 'fa38b9328d4788e489638a7d65b87cfdd5432a47bcb9d1bce1a5cf3201b0ab78',
  price: '4f6510396d25784e6526502f6863aae6563ecd0e78ce6ce6c3fcb9e5f051be73',
  guard: '080707d8f1ad1a513cdd5dbd276ca7dfcf5bd8fa1fe01d82084f1b7ac75d44d8',
}

/** The public orbit's own contract, where every lap by itself is written down, and the three accounts that write there. */
const REGISTRY = 'CAH36YX7YUUX65Z5AZWSFKBWMPCJNWV4Z5LHHDF76MV4XEF32JZCJ2XZ'
const REPORTERS = [
  'GCTNPMI7HDT7FJI52NHETJHWLWGDOHIZGP6YC2H76LDLZROQ7LXOA42M',
  'GBUZ22MEISIMEGJG75TBHJVXEGP7NTNJVCO476KPUJ24EVHIJCCHFLFV',
  'GDRXSDVG53DW7EBTJH2IMMGBDLI5I4Q4FNKHYOGX3O4O2F3BMXC6SC5A',
]

/** What can be broken: where the prepared transaction has to go, and what Halley then has to say. */
const CARDS = {
  'pool-a-pays-less': ['Pool A', 'pays less', c => c.pools.A, 'set_short_delivery'],
  'pool-a-empty': ['Pool A', 'empty', c => c.pools.A, 'drain'],
  'pool-a-frozen': ['Pool A', 'frozen', c => c.coins.usd, 'set_authorized'],
  'pool-c-pays-less': ['Pool C', 'pays less', c => c.pools.C, 'set_short_delivery'],
  'pool-c-empty': ['Pool C', 'empty', c => c.pools.C, 'drain'],
  'pool-c-frozen': ['Pool C', 'frozen', c => c.coins.usd, 'set_authorized'],
  'price-1-silent': ['Price 1', 'silent', c => c.prices[0], 'set'],
  'price-1-lies': ['Price 1', 'lies', c => c.prices[0], 'set'],
  'price-2-silent': ['Price 2', 'silent', c => c.prices[1], 'set'],
  'price-2-lies': ['Price 2', 'lies', c => c.prices[1], 'set'],
  'dollar-frozen': ['dollar', 'frozen', c => c.coins.usd, 'set_authorized'],
  'euro-frozen': ['euro', 'frozen', c => c.coins.eur, 'set_authorized'],
  nothing: [null, null, c => c.pools.A, 'set_short_delivery'],
}
const NAMES = { empty: 'is empty', frozen: 'is frozen', silent: 'has gone silent', lies: 'lies' }
/** We say beforehand that Halley does not see a cheat of half a percent or less. People accept that much when they pay. */
const TOO_SMALL = 50

class CannotTell extends Error {}
const sha = data => createHash('sha256').update(data).digest()
const hex = data => Buffer.from(data).toString('hex')

// ---- Stellar, without a library ----

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
function checksum(bytes) {
  let crc = 0
  for (const byte of bytes) {
    crc ^= byte << 8
    for (let i = 0; i < 8; i++) crc = crc & 0x8000 ? (crc << 1) ^ 0x1021 : crc << 1
  }
  return [crc & 0xff, (crc >> 8) & 0xff]
}
/** The address of a public key: G, the key and a checksum, five bits a letter. */
function accountOf(key) {
  const bytes = [6 << 3, ...key]
  let [bits, text] = ['', '']
  for (const byte of [...bytes, ...checksum(bytes)]) bits += byte.toString(2).padStart(8, '0')
  for (let i = 0; i < bits.length; i += 5) text += LETTERS[Number.parseInt(bits.slice(i, i + 5).padEnd(5, '0'), 2)]
  return text
}
const bytesOf = address => {
  let bits = ''
  for (const letter of address) bits += LETTERS.indexOf(letter).toString(2).padStart(5, '0')
  return Buffer.from(bits.match(/.{8}/g).map(b => Number.parseInt(b, 2))).subarray(1, 33)
}
const u32 = (...numbers) =>
  Buffer.concat(
    numbers.map(n => {
      const b = Buffer.alloc(4)
      b.writeUInt32BE(n)
      return b
    }),
  )
/** A word the way Stellar writes it: its length, its letters, and zeros up to a multiple of four. */
const word = text => Buffer.concat([u32(text.length), Buffer.from(text), Buffer.alloc((4 - (text.length % 4)) % 4)])

async function ask(method, params) {
  for (let tries = 0; ; tries++) {
    try {
      const answer = await fetch(RPC[tries % 2], {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
        signal: AbortSignal.timeout(10_000),
      })
      const { result, error } = await answer.json()
      if (result) return result
      throw new Error(error?.message ?? `status ${answer.status}`)
    } catch (error) {
      if (tries === 7) throw new CannotTell(`Stellar's servers do not answer: ${error.message}`)
      await sleep(400 * (tries + 1))
    }
  }
}
async function record(path) {
  for (let tries = 0; ; tries++) {
    try {
      const answer = await fetch(RECORD + path, { signal: AbortSignal.timeout(10_000) })
      if (answer.ok) return await answer.json()
      if (answer.status === 404 && tries >= 9) return null
      throw new Error(`status ${answer.status}`)
    } catch (error) {
      if (tries === 9) throw new CannotTell(`Stellar's public record does not answer: ${error.message}`)
      await sleep(700)
    }
  }
}
/** The public record keeps every transaction, so rounds can be rechecked for as long as the test network lives. */
async function transaction(hash) {
  const found = await record(`/transactions/${hash}`)
  if (!found) throw new CannotTell(`Stellar's public record does not know the transaction ${hash}`)
  if (!/^\d+$/.test(found.paging_token)) throw new CannotTell('Stellar did not report the transaction order')
  return {
    order: BigInt(found.paging_token),
    ledger: found.ledger,
    worked: found.successful,
    at: found.created_at,
    from: found.source_account,
    envelope: Buffer.from(found.envelope_xdr, 'base64'),
  }
}
/** The fingerprint of the code behind each address. */
async function codeOf(contracts) {
  // A contract's own entry: contract data, its address, "the contract itself", kept for good.
  const keys = contracts.map(c => Buffer.concat([u32(6, 1), bytesOf(c), u32(20, 1)]).toString('base64'))
  const { entries } = await ask('getLedgerEntries', { keys })
  const code = new Map(entries.map(e => [e.key, hex(Buffer.from(e.xdr, 'base64').subarray(60, 92))]))
  return keys.map(k => code.get(k))
}

/** Writes the size of the cheat into a prepared transaction. Until now nobody but this program knows it. */
function setCheat(raw, hundredths) {
  const place = Buffer.concat([word('set_short_delivery'), u32(1, 3)])
  let found = 0
  for (let i = raw.indexOf(place); i >= 0; i = raw.indexOf(place, i + 1)) {
    raw.writeUInt32BE(hundredths, i + place.length)
    found++
  }
  if (found !== 2) throw new CannotTell('the prepared transaction does not look as expected')
}
/** Signs a transaction that has no signature yet. What is signed is the network's name and the transaction, hashed together. */
function signed(raw, me) {
  const body = raw.subarray(0, -4)
  const hash = sha(Buffer.concat([sha(NETWORK), body]))
  const signature = sign(null, hash, me.secret)
  return { hash: hex(hash), bytes: Buffer.concat([body, u32(1), me.key.subarray(-4), u32(64), signature]).toString('base64') }
}

// ---- What Halley says ----

/** The same rule for writing an answer down as Halley's: names in order, no spaces. */
const inOrder = value =>
  Array.isArray(value)
    ? `[${value.map(inOrder).join(',')}]`
    : value && typeof value === 'object'
      ? `{${Object.keys(value)
          .sort()
          .map(k => `${JSON.stringify(k)}:${inOrder(value[k])}`)
          .join(',')}}`
      : JSON.stringify(value)
const fingerprint = answer => hex(sha(`orbit/v1/answer\n${inOrder(answer)}`))

/** Reads a played transaction. Only its envelope is needed, which holds the contract, the call and the size of a cheat. */
function whatWasPlayed(envelope, copy) {
  for (const [id, [, , place, call]] of Object.entries(CARDS)) {
    if (id === 'nothing' || !envelope.includes(Buffer.concat([bytesOf(place(copy)), word(call)]))) continue
    if (call === 'set_short_delivery') {
      const at = Buffer.concat([word(call), u32(1, 3)])
      const size = envelope.readUInt32BE(envelope.indexOf(at) + at.length)
      return size ? { card: id, size } : { card: 'nothing', size: null }
    }
    if (call === 'drain') return { card: id, size: null }
    // A freeze names whom it freezes, and a price says how old it is.
    if (call === 'set_authorized') {
      const who = id === 'dollar-frozen' || id === 'euro-frozen' ? copy.carrier : copy.pools[id === 'pool-a-frozen' ? 'A' : 'C']
      if (
        envelope.includes(
          Buffer.concat([
            word(call),
            u32(2, 18, who === copy.carrier ? 0 : 1),
            who === copy.carrier ? u32(0) : Buffer.alloc(0),
            bytesOf(who),
          ]),
        )
      )
        return { card: id, size: null }
      continue
    }
    const at = Buffer.concat([word('set'), u32(2, 10)])
    const old = envelope.readBigUInt64BE(envelope.indexOf(at) + at.length + 20) > 0n
    if (old === id.endsWith('silent')) return { card: id, size: null }
  }
  return null
}

const describe = ({ card, size }) => {
  const [place, fault] = CARDS[card]
  if (!place) return 'nothing. I only touched a switch and left it off'
  return size === null ? `${place} ${NAMES[fault]}` : `${place} pays ${(size / 100).toFixed(2)}% less than it promises`
}

// Check the two signed orders in the recorded Pool C example against the public record.
// The original quote was simulated. The minimum, actual transfers and failed guard call are on Stellar.
async function comparePayments({ copy, payment }, change, told, must) {
  const order = async hash => {
    if (!/^[0-9a-f]{64}$/.test(hash)) throw new CannotTell('missing payment hash')
    const page = await record(`/transactions/${hash}/operations?include_failed=true`)
    const rows = page?._embedded?.records
    if (!rows?.length) throw new CannotTell('no operations available for this payment')
    const [op] = rows
    must('one call from the payer', rows.length === 1 && op.source_account === copy.payer && op.transaction_hash === hash)
    const bytes = op.parameters?.map(p => Buffer.from(p.value, 'base64')) ?? []
    return { op, bytes }
  }
  const [{ op: sent, bytes: plain }, { op: held, bytes: guarded }] = await Promise.all([
    order(payment.direct.hash),
    order(payment.guarded.hash),
  ])
  const address = id => Buffer.concat([u32(18, 1), bytesOf(id)])
  const integer = n => {
    const value = Buffer.alloc(16)
    value.writeBigUInt64BE(n, 8)
    return Buffer.concat([u32(10), value])
  }
  const symbol = name => Buffer.concat([u32(15), word(name)])
  const field = (name, value) => guarded[2]?.includes(Buffer.concat([symbol(name), value]))
  const pool = copy.pools.C
  const floor = (BigInt(payment.promised) * 995n + 999n) / 1000n
  must(
    'the direct swap used Pool C and the guard called execute_exact_in',
    plain[0]?.equals(address(pool)) &&
      plain[1]?.equals(symbol('swap')) &&
      guarded[0]?.equals(address(copy.guard)) &&
      guarded[1]?.equals(symbol('execute_exact_in')) &&
      field('venue', address(pool)),
  )
  must(
    'both orders specified 100 ODEUR with the same minimum output',
    plain[3]?.equals(address(copy.coins.eur)) &&
      plain[4]?.equals(integer(1_000_000_000n)) &&
      plain[5]?.equals(integer(floor)) &&
      field('token_in', address(copy.coins.eur)) &&
      field('token_out', address(copy.coins.usd)) &&
      field('amount_in', plain[4]) &&
      field('min_out', plain[5]),
  )
  // Operation ids are transaction paging tokens plus the 1-based operation number.
  must(
    'the guard call failed after the change and the answer was recorded before the direct swap succeeded',
    held.transaction_successful === false &&
      sent.transaction_successful === true &&
      BigInt(held.id) - 1n > change.order &&
      BigInt(held.id) - 1n < told.order &&
      told.order < BigInt(sent.id) - 1n,
  )
  const moves = sent.asset_balance_changes
  if (!moves) throw new CannotTell('no balance changes returned')
  const transfer = (asset, from, to, amount) =>
    moves.some(
      m =>
        m.type === 'transfer' &&
        m.asset_issuer === copy.boss &&
        m.asset_code === asset &&
        m.from === from &&
        m.to === to &&
        m.amount === amount,
    )
  const paid = BigInt(payment.direct.got)
  const amount = `${paid / 10_000_000n}.${String(paid % 10_000_000n).padStart(7, '0')}`
  must(
    `the direct payment spent 100 ODEUR and received ${amount} ODUSD, below the minimum`,
    moves.length === 2 &&
      transfer('ODEUR', copy.payer, pool, '100.0000000') &&
      transfer('ODUSD', pool, copy.payer, amount) &&
      payment.promised === payment.arrives &&
      payment.guarded.got === null &&
      floor > paid,
  )
}

/** Is the answer right? Everything here can be read on Stellar by anyone. `secret` is what this program played, if it knows. */
async function check(round, secret) {
  const { copy, answer: sealed } = round
  const checks = []
  const must = (what, holds) => checks.push({ what, holds: !!holds })
  if (!sealed || !round.told)
    return { result: 'FAIL', why: round.problem ? `Halley broke down: ${round.problem}` : 'Halley gave no answer', checks }
  const { answer, digest } = sealed
  const [mine, told, trip] = await Promise.all([
    transaction(round.played.hash),
    transaction(round.told.hash),
    answer.trip && transaction(answer.trip.hash),
  ])
  const seen = whatWasPlayed(mine.envelope, copy)
  if (!seen) throw new CannotTell('the transaction that was played is none of the prepared ones')
  if (secret) must('what I broke is what Stellar shows', seen.card === secret.card && seen.size === secret.size && mine.from === copy.boss)
  must('the answer was not changed: its fingerprint fits', fingerprint(answer) === digest && answer.round === round.id)
  must(
    'that fingerprint is on Stellar, written after the break',
    mine.worked && told.worked && told.order > mine.order && told.envelope.includes(Buffer.from(digest, 'hex')),
  )
  if (trip)
    must(
      "Halley's own dollar was refused on Stellar after the break",
      !trip.worked && trip.order > mine.order && trip.order < told.order && trip.from === copy.carrier,
    )

  const [place, fault] = CARDS[seen.card]
  const small = seen.size !== null && seen.size <= TOO_SMALL
  must(
    place && !small ? 'Halley named the right place and the right fault' : 'Halley accused nobody',
    place && !small
      ? answer.verdict === 'stopped' &&
          answer.place === place &&
          answer.fault === fault &&
          (seen.size === null || Math.abs(answer.short - seen.size) <= 1)
      : answer.verdict === 'fine',
  )
  if (round.id === '7c3646d2-5147-44c5-a341-89d16b0f069e') await comparePayments(round, mine, told, must)
  const wrong = checks.filter(c => !c.holds)
  // Stellar rounds the time of a ledger up to a second, so a very quick answer can seem to come before the question.
  const seconds = Math.max(0, (Date.parse(answer.at) - Date.parse(mine.at)) / 1_000)
  return { result: wrong.length ? 'FAIL' : 'PASS', why: wrong.map(c => c.what).join('; '), checks, seen, seconds }
}

// ---- The public dollar's record, counted on Stellar ----

/** Every report that one of the three accounts wrote since then. Newest first, up to 200 at a time. */
async function reportsOf(account, since) {
  const found = []
  const numberAfter = (envelope, name) => {
    const at = Buffer.concat([word(name), u32(3)])
    const place = envelope.indexOf(at)
    return place < 0 ? null : envelope.readUInt32BE(place + at.length)
  }
  for (let path = `/accounts/${account}/transactions?order=desc&limit=200`; path; ) {
    const page = await record(path)
    const records = page?._embedded.records ?? []
    for (const { created_at, successful, envelope_xdr } of records) {
      if (Date.parse(created_at) < since) return found
      const envelope = Buffer.from(envelope_xdr, 'base64')
      if (!successful || !envelope.includes(Buffer.concat([bytesOf(REGISTRY), word('report')]))) continue
      found.push({ at: Date.parse(created_at), ledger: numberAfter(envelope, 'measured_ledger'), health: numberAfter(envelope, 'health') })
    }
    path = records.length === 200 ? page._links.next.href.replace(RECORD, '') : null
  }
  return found
}
async function countLaps(hours) {
  const since = Date.now() - hours * 3_600_000
  const laps = new Map()
  for (const reports of await Promise.all(REPORTERS.map(r => reportsOf(r, since))))
    for (const { at, ledger, health } of reports) {
      const lap = laps.get(ledger) ?? { at, votes: [] }
      laps.set(ledger, { at: Math.min(at, lap.at), votes: [...lap.votes, health] })
    }
  // A lap counts when two of the three accounts said the same about it. That is the contract's own rule.
  const agreed = [...laps.values()]
    .map(({ at, votes }) => ({ at, health: [1, 2].find(h => votes.filter(v => v === h).length >= 2) }))
    .filter(l => l.health)
    .sort((a, b) => a.at - b.at)
  const time = at => `${new Date(at).toISOString().slice(0, 16).replace('T', ' ')} UTC`
  const stuck = agreed.filter(l => l.health === 2)
  const gaps = agreed.slice(1).map((l, i) => (l.at - agreed[i].at) / 60_000)
  return {
    from: agreed.length ? time(agreed[0].at) : null,
    to: agreed.length ? time(agreed.at(-1).at) : null,
    laps: agreed.length,
    home: agreed.length - stuck.length,
    stuck: stuck.map(l => time(l.at)),
    longestWaitMinutes: gaps.length ? Number(Math.max(...gaps).toFixed(1)) : null,
  }
}

// ---- One round ----

const args = process.argv.slice(2)
const flag = name => args.includes(`--${name}`)
const option = (name, fallback) => (flag(name) ? args[args.indexOf(`--${name}`) + 1] : fallback)
const server = option('server', process.env.HALLEY ?? PUBLIC).replace(/\/$/, '')
const json = flag('json')
const say = (...lines) => json || console.log(...lines)
const link = hash => `https://stellar.expert/explorer/testnet/tx/${hash}`

/** The question never reached the server, so it may be asked again whatever it was. */
const NEVER_ARRIVED = ['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'UND_ERR_CONNECT_TIMEOUT']
/** The line between this computer and the server may drop for a moment. Reading again does no harm. Taking a copy twice would. */
async function halley(path, body) {
  for (let tries = 1; ; tries++) {
    try {
      return await once(path, body)
    } catch (error) {
      if (tries === 5 || !(error.neverArrived || (error.cutOff && !body))) throw error
      await sleep(1000 * tries)
    }
  }
}
async function once(path, body) {
  let answer
  try {
    answer = await fetch(server + path, {
      ...(body && { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(30_000),
    })
  } catch (error) {
    const code = error.cause?.code
    throw Object.assign(new CannotTell(`Halley's server does not answer: ${code ?? error.message}`), {
      neverArrived: NEVER_ARRIVED.includes(code),
      cutOff: true,
    })
  }
  const said = await answer.json().catch(() => null)
  if (answer.ok && said) return said
  throw Object.assign(new CannotTell(said?.message ?? `Halley's server answered with ${answer.status}, and the rest was cut off`), {
    code: said?.code,
    cutOff: !said || answer.status === 502,
  })
}
async function takeCopy(key) {
  const began = Date.now()
  // A long list is worth an hour's wait. A visitor with one question is not kept waiting.
  const patience = flag('list') ? { NONE_READY: 15, BUSY: 15, TOO_MANY_ROUNDS: 65 } : { NONE_READY: 4, BUSY: 4 }
  for (;;) {
    try {
      return (await halley('/v1/rounds', { key, ours: flag('ours') })).id
    } catch (error) {
      if (Date.now() - began > (patience[error.code] ?? 0) * 60_000) throw error
      say(`   ${error.message}`)
      await sleep(error.code === 'TOO_MANY_ROUNDS' ? 120_000 : 15_000)
    }
  }
}
/** Follows a round until `enough` says so. */
async function follow(id, enough, round = { version: 0 }) {
  for (const end = Date.now() + 240_000; Date.now() < end; ) {
    round = await halley(`/v1/rounds/${id}?after=${round.version}`)
    if (enough(round) || round.state === 'over') return round
    await sleep(100)
  }
  throw new CannotTell('the round took longer than four minutes')
}

/** One line of a list: what to break, and for a pool that cheats by how many percent. */
function fromLine(line) {
  const [card, percent] = line.split(/\s+/)
  const cheats = CARDS[card]?.[1] === 'pays less'
  const size = cheats ? Math.round(Number(percent) * 100) : null
  if (!CARDS[card] || (cheats ? !(size > 0 && size <= 5_000) : percent))
    throw new CannotTell(`the list has a line I do not understand: ${line}`)
  return { card, size }
}
function choose() {
  const cards = Object.keys(CARDS)
  const card = option('card', cards[randomInt(cards.length)])
  if (!CARDS[card]) throw new CannotTell(`there is no card "${card}". There are: ${cards.join(', ')}`)
  if (CARDS[card][1] !== 'pays less') return { card, size: null }
  return { card, size: flag('cheat') ? Math.round(Number(option('cheat')) * 100) : randomInt(100, 5_001) }
}

/** Do I really hold the only key? Is this the same code as the public orbit? Both questions go to Stellar, not to Halley. */
async function inspect(copy, me) {
  const [account, code] = await Promise.all([
    record(`/accounts/${copy.boss}`),
    codeOf([copy.pools.A, copy.pools.C, ...copy.prices, copy.guard]),
  ])
  const inCharge = account.signers.filter(s => s.weight > 0).map(s => s.key)
  if (inCharge.length !== 1 || inCharge[0] !== me.account) throw new CannotTell('somebody else can still change this copy')
  const { pool, price, guard } = CODE
  if (code.join() !== [pool, pool, price, price, guard].join()) throw new CannotTell('this copy runs other code than the public orbit')
}

async function play(mine = choose()) {
  const { privateKey: secret, publicKey } = generateKeyPairSync('ed25519')
  const key = publicKey.export({ format: 'der', type: 'spki' }).subarray(-32)
  const me = { secret, key, account: accountOf(key) }

  const id = await takeCopy(me.account)
  const open = await follow(id, r => r.cards)
  if (!open.cards) return { round: open, mine }
  await inspect(open.copy, me)
  say('   I have a private copy of the route. Stellar says that my key alone can change it, and that it runs the same code.')

  const card = open.cards.find(c => c.card === mine.card)
  const raw = Buffer.from(card.unsigned, 'base64')
  if (mine.size !== null) setCheat(raw, mine.size)
  const seen = whatWasPlayed(raw, open.copy)
  if (seen?.card !== mine.card || seen.size !== mine.size) throw new CannotTell('the prepared transaction does something else than it says')
  const { hash, bytes } = signed(raw, me)
  say(`   My secret: ${describe(mine)}.`)
  // Straight to Stellar. Once it lands anyone can read it.
  await ask('sendTransaction', { transaction: bytes })
  let landed
  do {
    await sleep(500)
    landed = await ask('getTransaction', { hash })
  } while (landed.status === 'NOT_FOUND')
  if (landed.status !== 'SUCCESS') throw new CannotTell(`Stellar did not take my change: ${link(hash)}`)
  say(`   It is on Stellar, in ledger ${landed.ledger}: ${link(hash)}`)

  const answered = await follow(id, r => r.answer && r.told, open)
  if (answered.answer) say(`   Halley: "${answered.answer.answer.says}"`)
  if (answered.answer?.answer.trip) say(`   Its dollar was refused here: ${link(answered.answer.answer.trip.hash)}`)
  const round = await follow(id, r => r.state === 'over', answered)
  for (const line of others(round)) say(`   ${line}`)
  return { round: { ...round, played: { ...round.played, hash } }, mine }
}

/** What everybody else saw, and what became of money that was on its way. */
function others({ looks, payment }) {
  const lines = []
  if (looks)
    lines.push(
      `Of five ordinary checks, ${looks.filter(l => l.alarm).length || 'none'} noticed: ${
        looks
          .filter(l => l.alarm)
          .map(l => l.id)
          .join(', ') || '-'
      }.`,
    )
  if (payment?.direct?.got && payment.guarded && !payment.guarded.got) {
    const show = atoms => {
      const cents = BigInt(atoms) / 100_000n
      return `${cents / 100n}.${String(cents % 100n).padStart(2, '0')}`
    }
    // The guard also holds back a payment that would have been fine, when it cannot trust a price. That is no money saved.
    if (BigInt(payment.direct.got) * 200n >= BigInt(payment.arrives) * 199n)
      return [...lines, `A payment without the guard arrived in full. Through the guard it was held back: ${link(payment.guarded.hash)}`]
    lines.push(
      `A payment that was checked before my break got ${show(payment.direct.got)} of ${show(payment.arrives)}: ${link(payment.direct.hash)}`,
    )
    lines.push(`The same payment through Halley's guard was undone: ${link(payment.guarded.hash)}`)
  }
  return lines
}

const saved = ({ id, copy, answer, told, played, problem, takenAt }) => ({
  id,
  takenAt,
  copy,
  answer,
  told,
  played: { hash: played.hash },
  ...(problem && { problem }),
})
function report(n, of, round, { result, why, checks, seconds }) {
  if (json) return console.log(JSON.stringify({ round: round?.id ?? null, result, why, checks, seconds: seconds ?? null }))
  for (const c of checks) console.log(`   ${c.holds ? 'yes' : 'NO '}  ${c.what}`)
  console.log(`   ${result}${result === 'PASS' ? ` in ${seconds.toFixed(1)} seconds` : `: ${why}`}${of > 1 ? `   (${n} of ${of})` : ''}\n`)
}

async function main() {
  if (flag('help')) return console.log(HELP)
  const results = []
  const kept = []
  const run = async (n, of, work) => {
    let round = null
    let end
    let offline = false
    try {
      const done = await work()
      round = done.round
      end = await check(round, done.mine)
    } catch (error) {
      if (!(error instanceof CannotTell)) throw error
      offline = !!error.neverArrived
      end = { result: 'CANNOT TELL', why: error.message, checks: [] }
    }
    results.push(end)
    // A round that did not end is kept as well. Leaving it out would make the rest look better than it was.
    kept.push(round?.played?.hash ? saved(round) : { id: round?.id ?? null, unfinished: end.why })
    if (flag('save')) await writeFile(option('save'), `${JSON.stringify({ server, rounds: kept }, null, 1)}\n`)
    report(n, of, round, end)
    return offline
  }

  if (flag('laps')) {
    say("LEDGER. The public dollar's laps, counted on Stellar. Halley's server is not asked.\n")
    const count = await countLaps(Number(option('laps')) || 24).catch(error => {
      if (!(error instanceof CannotTell)) throw error
      return { problem: error.message, laps: 0 }
    })
    if (json) console.log(JSON.stringify(count))
    if (count.laps) {
      say(`   From ${count.from} to ${count.to}, ${count.laps} laps were written down.`)
      say(`   ${count.home} came home, ${count.stuck.length} did not${count.stuck.length ? `: ${count.stuck.join(', ')}` : ''}.`)
      say(`   The longest time between two of them was ${count.longestWaitMinutes} minutes. One leaves every 5.`)
      say('\n   The three accounts that write this down are ours. What you can see is that nobody rewrote it afterwards.')
    } else say(`   I cannot tell. ${count.problem ?? 'Nothing was written down in that time.'}`)
    process.exitCode = count.laps ? 0 : 2
    return
  }
  if (flag('offline')) {
    say('OFFLINE. No network is used. This only shows that no saved answer was changed since it was given.\n')
    for (const { id, answer, unfinished } of JSON.parse(await readFile(option('offline'), 'utf8')).rounds) {
      if (unfinished) {
        results.push({ result: 'CANNOT TELL' })
        say(`   CANNOT TELL  ${unfinished}`)
        continue
      }
      const holds = !!answer && fingerprint(answer.answer) === answer.digest && answer.answer.round === id
      const end = { result: holds ? 'PASS' : 'FAIL', why: holds ? '' : 'the fingerprint does not fit', checks: [], seconds: 0 }
      results.push(end)
      say(`   ${end.result}  ${id}  ${answer?.answer.says ?? 'no answer'}`)
    }
  } else if (flag('recheck')) {
    const { rounds } = JSON.parse(await readFile(option('recheck'), 'utf8'))
    say(`LEDGER. ${rounds.length} saved rounds, checked against Stellar alone. Halley's server is not asked.\n`)
    for (const [i, round] of rounds.entries()) {
      say(`${i + 1}. ${round.answer?.answer.says ?? 'No answer'}`)
      await run(i + 1, rounds.length, async () => {
        if (round.unfinished) throw new CannotTell(round.unfinished)
        return { round, mine: null }
      })
    }
  } else {
    const lines = flag('list') ? (await readFile(option('list'), 'utf8')).split('\n').filter(l => l.trim() && !l.startsWith('#')) : null
    const list = lines?.map(l => fromLine(l.trim()))
    const rounds = list?.length ?? Number(option('rounds', 1))
    if (list && flag('save') && existsSync(option('save'))) kept.push(...JSON.parse(await readFile(option('save'), 'utf8')).rounds)
    if (kept.length) say(`${kept.length} rounds are done already. I go on after them.\n`)
    say(`LIVE. ${server} against me, on Stellar's test network. No real money.\n`)
    for (let n = kept.length + 1; n <= rounds; n++) {
      say(`${n}. Taking a copy`)
      const offline = await run(n, rounds, () => play(list?.[n - 1]))
      if (offline && list && flag('save') && n < rounds) {
        say(
          'Paused after repeated connection failures. This round is saved as unfinished. Run the same command to continue with the next one.',
        )
        break
      }
    }
    if (kept.length > results.length) say('This count covers this session only. Recheck the saved file for all sessions.')
  }
  const count = what => results.filter(r => r.result === what).length
  say(`${count('PASS')} right, ${count('FAIL')} wrong, ${count('CANNOT TELL')} not finished.`)
  process.exitCode = count('FAIL') ? 1 : count('CANNOT TELL') || !results.length ? 2 : 0
}
main().catch(error => {
  if (error instanceof CannotTell) console.error(`I cannot start: ${error.message}`)
  else console.error(`This exam itself has a fault: ${error.stack}`)
  process.exitCode = 2
})
