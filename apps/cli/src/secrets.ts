/** Looks for keys and passwords in every version of every file ever committed. Run: pnpm check:secrets */
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { StrKey } from '@stellar/stellar-sdk'

const KINDS: [string, RegExp][] = [
  ['a private key file', /-----BEGIN (?:[A-Z]+ )*PRIVATE KEY-----/],
  ['a GitHub token', /\bgh[pousr]_[A-Za-z0-9]{36}/],
  ['an Amazon key', /\bAKIA[0-9A-Z]{16}\b/],
  ['a key for a paid service', /\bsk-[A-Za-z0-9_-]{20,}/],
  ['a private key for Arc or Ethereum', /(?:secret|private|arc)["'_a-z]*\s*[:=]\s*["'`]0x[0-9a-f]{64}["'`]/i],
  // One of our tests has a made-up name and password in an address, to show that it is turned down.
  ['a password in a web address', /\b[a-z]+:\/\/(?!me:pw@)[^\s/:@'"`$]+:[^\s/@'"`$]+@/],
]
const SEED = /\bS[A-Z2-7]{55}\b/g

const git = spawn('git', ['log', '--all', '-p', '--no-color', '--no-ext-diff', '--format=commit %h'], {
  stdio: ['ignore', 'pipe', 'inherit'],
})
const finished = new Promise<number | null>(done => git.once('close', done))
let [commit, file, lines] = ['', '', 0]
const found = new Set<string>()
for await (const line of createInterface({ input: git.stdout })) {
  if (line.startsWith('commit ')) commit = line.slice(7)
  else if (line.startsWith('+++ ')) file = line.slice(6)
  else if (line.startsWith('+')) {
    lines++
    for (const [what, pattern] of KINDS) if (pattern.test(line)) found.add(`${what} in ${file}, commit ${commit}`)
    // Many things look like a Stellar seed. Only a real one has the right check digits.
    for (const [text] of line.matchAll(SEED))
      if (StrKey.isValidEd25519SecretSeed(text)) found.add(`a Stellar secret key in ${file}, commit ${commit}`)
  }
}
if ((await finished) !== 0) throw new Error('git could not read the history')
// What was found is never printed, only where it is.
for (const what of found) console.error(what)
console.log(found.size ? `${found.size} found.` : `Nothing found in ${lines.toLocaleString('en')} added lines.`)
process.exitCode = found.size ? 1 : 0
